import { z } from 'zod';

import { supabase } from '@/src/lib/supabase';
import type { PhotoCandidate } from './PhotoConfirmationScreen';

const MAX_PHOTO_BYTES = 4_194_304;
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

export async function uploadAndRecognizePhoto(photo: PreparedPhoto): Promise<RecognitionResult> {
  if (!ALLOWED_MIME_TYPES.has(photo.mimeType)) {
    throw new PhotoRecognitionApiError('INVALID_IMAGE');
  }

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new PhotoRecognitionApiError('AUTH_REQUIRED');

  let response: Response;
  try {
    response = await fetch(photo.uri);
  } catch {
    throw new PhotoRecognitionApiError('INVALID_IMAGE');
  }
  if (!response.ok) throw new PhotoRecognitionApiError('INVALID_IMAGE');

  const bytes = await response.arrayBuffer();
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) {
    throw new PhotoRecognitionApiError('INVALID_IMAGE');
  }

  const storagePath = `${userData.user.id}/${uniqueFileName()}.${extensionFor(photo.mimeType)}`;
  const { error: uploadError } = await supabase.storage.from('food-scans').upload(
    storagePath,
    bytes,
    { contentType: photo.mimeType, upsert: false },
  );
  if (uploadError) throw new PhotoRecognitionApiError('UPLOAD_FAILED');

  try {
    const { data, error } = await supabase.functions.invoke('recognize-ingredients', {
      body: { storagePath },
    });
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
    try {
      await supabase.storage.from('food-scans').remove([storagePath]);
    } catch {
      // Preserve the recognition failure. The tracked scan remains available for later cleanup.
    }
    throw error;
  }
}
