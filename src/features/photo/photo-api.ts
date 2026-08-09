import { z } from 'zod';

import { supabase } from '@/src/lib/supabase';
import type { PhotoCandidate } from './PhotoConfirmationScreen';

const MAX_PHOTO_BYTES = 4_194_304;
const DEFAULT_STAGE_TIMEOUT_MS = 15_000;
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

class PhotoAttemptStoppedError extends Error {
  constructor() {
    super('PHOTO_ATTEMPT_STOPPED');
    this.name = 'PhotoAttemptStoppedError';
  }
}

function stageTimeout(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_STAGE_TIMEOUT_MS;
}

async function runBounded<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  attemptSignal: AbortSignal,
  timeoutMs: number,
): Promise<T> {
  if (attemptSignal.aborted) throw new PhotoAttemptStoppedError();
  const controller = new AbortController();
  const stop = () => controller.abort();
  attemptSignal.addEventListener('abort', stop, { once: true });
  const deadline = setTimeout(stop, timeoutMs);
  try {
    return await new Promise<T>((resolve, reject) => {
      const stopped = () => reject(new PhotoAttemptStoppedError());
      controller.signal.addEventListener('abort', stopped, { once: true });
      Promise.resolve()
        .then(() => operation(controller.signal))
        .then(resolve, reject)
        .finally(() => controller.signal.removeEventListener('abort', stopped));
    });
  } finally {
    clearTimeout(deadline);
    attemptSignal.removeEventListener('abort', stop);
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

async function errorPayload(error: unknown, data: unknown): Promise<unknown> {
  if (data) return data;
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      return await context.json();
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

  const timeoutMs = stageTimeout(options.timeoutMs);
  const attemptController = options.signal ? null : new AbortController();
  const signal = options.signal ?? attemptController!.signal;
  let uploaded = false;
  let cleanup: (() => Promise<void>) | undefined;

  try {
    const { data: userData, error: userError } = await runBounded(
      () => supabase.auth.getUser(),
      signal,
      timeoutMs,
    );
    if (userError || !userData.user) throw new PhotoRecognitionApiError('AUTH_REQUIRED');

    let bytes: ArrayBuffer;
    try {
      bytes = await runBounded(async (stageSignal) => {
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
        await runBounded(async () => {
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
      uploadResult = await runBounded(() => upload, signal, timeoutMs);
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

    const { data, error } = await runBounded(
      (stageSignal) => supabase.functions.invoke('recognize-ingredients', {
        body: { storagePath },
        signal: stageSignal,
        timeout: timeoutMs,
      }),
      signal,
      timeoutMs,
    );
    if (error) {
      const payload = await errorPayload(error, data);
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
