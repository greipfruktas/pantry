import { z } from 'zod';

import { supabase } from '@/src/lib/supabase';
import type { PhotoCandidate } from './PhotoConfirmationScreen';
import {
  PhotoAttemptStoppedError,
  photoStageTimeout,
  runPhotoAttemptStage,
} from './photo-attempt';

const MAX_PHOTO_BYTES = 4_194_304;
const MAX_ERROR_PAYLOAD_BYTES = 65_536;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png']);

const RecognitionResponseSchema = z.object({
  candidates: z.array(z.object({
    confidence: z.number().min(0).max(1),
    name: z.string().trim().min(1).max(80),
  }).strict()).max(50),
  scanId: z.string().uuid(),
}).strict();

const RecognitionServerErrorCodeSchema = z.enum([
  'AUTH_REQUIRED',
  'INVALID_INPUT',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
]);

export type PhotoRecognitionApiErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_IMAGE'
  | 'UPLOAD_FAILED'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED';

export interface RecognitionResult {
  candidates: PhotoCandidate[];
  scanId: string;
}

export interface PreparedPhoto {
  mimeType: 'image/jpeg' | 'image/png';
  uri: string;
}

export interface PhotoAttemptOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export class PhotoRecognitionApiError extends Error {
  constructor(readonly code: PhotoRecognitionApiErrorCode) {
    super(code);
    this.name = 'PhotoRecognitionApiError';
  }
}

function uniqueFileName(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) return randomUuid;
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function extensionFor(mimeType: string): 'jpg' | 'png' {
  return mimeType === 'image/png' ? 'png' : 'jpg';
}

function declaredContentLength(context: Response): number | null {
  const value = context.headers.get('content-length');
  if (!value || !/^(?:0|[1-9][0-9]*)$/u.test(value)) return null;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : null;
}

function exceedsUtf8ByteLimit(value: string, limit: number): boolean {
  let length = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x7f) length += 1;
    else if (codePoint <= 0x7ff) length += 2;
    else if (codePoint <= 0xffff) length += 3;
    else length += 4;
    if (length > limit) return true;
  }
  return false;
}

async function parseResponseJson(context: Response, signal: AbortSignal): Promise<unknown> {
  const contentLength = declaredContentLength(context);
  if (contentLength !== null && contentLength > MAX_ERROR_PAYLOAD_BYTES) {
    throw new Error('FUNCTION_ERROR_BODY_TOO_LARGE');
  }
  if (!context.body) {
    const body = await context.text();
    if (signal.aborted) throw new PhotoAttemptStoppedError();
    if (exceedsUtf8ByteLimit(body, MAX_ERROR_PAYLOAD_BYTES)) {
      throw new Error('FUNCTION_ERROR_BODY_TOO_LARGE');
    }
    return JSON.parse(body);
  }
  const reader = context.body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let body = '';
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new PhotoAttemptStoppedError();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > MAX_ERROR_PAYLOAD_BYTES) {
        cancel();
        throw new Error('FUNCTION_ERROR_BODY_TOO_LARGE');
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return JSON.parse(body);
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

async function errorPayload(
  error: unknown,
  data: unknown,
  attemptSignal: AbortSignal,
  timeoutMs: number,
): Promise<unknown> {
  if (data) return data;
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      return await runPhotoAttemptStage(
        (stageSignal) => parseResponseJson(context, stageSignal),
        attemptSignal,
        timeoutMs,
      );
    } catch {
      return null;
    }
  }
  return null;
}

export async function uploadAndRecognizePhoto(
  photo: PreparedPhoto,
  options: PhotoAttemptOptions = {},
): Promise<RecognitionResult> {
  if (!ALLOWED_MIME_TYPES.has(photo.mimeType)) {
    throw new PhotoRecognitionApiError('INVALID_IMAGE');
  }

  const timeoutMs = photoStageTimeout(options.timeoutMs);
  const attemptController = options.signal ? null : new AbortController();
  const signal = options.signal ?? attemptController!.signal;
  let uploaded = false;
  let cleanup: (() => Promise<void>) | undefined;

  try {
    const { data: userData, error: userError } = await runPhotoAttemptStage(
      () => supabase.auth.getUser(),
      signal,
      timeoutMs,
    );
    if (userError || !userData.user) throw new PhotoRecognitionApiError('AUTH_REQUIRED');

    let bytes: ArrayBuffer;
    try {
      bytes = await runPhotoAttemptStage(async (stageSignal) => {
        const response = await fetch(photo.uri, { signal: stageSignal });
        if (!response.ok) throw new PhotoRecognitionApiError('INVALID_IMAGE');
        return await response.arrayBuffer();
      }, signal, timeoutMs);
    } catch (error) {
      if (error instanceof PhotoAttemptStoppedError || error instanceof PhotoRecognitionApiError) {
        throw error;
      }
      throw new PhotoRecognitionApiError('INVALID_IMAGE');
    }
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) {
      throw new PhotoRecognitionApiError('INVALID_IMAGE');
    }

    const storagePath = `${userData.user.id}/${uniqueFileName()}.${extensionFor(photo.mimeType)}`;
    const bucket = supabase.storage.from('food-scans');
    cleanup = async () => {
      const cleanupController = new AbortController();
      try {
        await runPhotoAttemptStage(async () => {
          const { error } = await bucket.remove([storagePath]);
          if (error) throw error;
        }, cleanupController.signal, timeoutMs);
      } catch {
        // A later bucket-level orphan sweep handles deletion failures.
      }
    };

    const upload = bucket.upload(
      storagePath,
      bytes,
      { contentType: photo.mimeType, upsert: false },
    );
    let uploadResult: Awaited<typeof upload>;
    try {
      uploadResult = await runPhotoAttemptStage(() => upload, signal, timeoutMs);
    } catch (error) {
      await cleanup();
      void upload.then((lateResult) => {
        if (!lateResult.error) return cleanup!();
      }).catch(() => undefined);
      if (error instanceof PhotoAttemptStoppedError) throw error;
      throw new PhotoRecognitionApiError('UPLOAD_FAILED');
    }
    if (uploadResult.error) {
      await cleanup();
      throw new PhotoRecognitionApiError('UPLOAD_FAILED');
    }
    uploaded = true;

    const { data, error } = await runPhotoAttemptStage(
      (stageSignal) => supabase.functions.invoke('recognize-ingredients', {
        body: { storagePath },
        signal: stageSignal,
        timeout: timeoutMs,
      }),
      signal,
      timeoutMs,
    );
    if (error) {
      const payload = await errorPayload(error, data, signal, timeoutMs);
      const parsedCode = RecognitionServerErrorCodeSchema.safeParse(
        (payload as { error?: { code?: unknown } } | null)?.error?.code,
      );
      if (!parsedCode.success) throw new PhotoRecognitionApiError('PROVIDER_UNAVAILABLE');
      if (parsedCode.data === 'INVALID_INPUT') throw new PhotoRecognitionApiError('INVALID_IMAGE');
      throw new PhotoRecognitionApiError(parsedCode.data);
    }

    const parsed = RecognitionResponseSchema.safeParse(data);
    if (!parsed.success) throw new PhotoRecognitionApiError('PROVIDER_UNAVAILABLE');
    return parsed.data;
  } catch (error) {
    if (uploaded && cleanup) await cleanup();
    if (error instanceof PhotoRecognitionApiError) throw error;
    throw new PhotoRecognitionApiError('PROVIDER_UNAVAILABLE');
  }
}
