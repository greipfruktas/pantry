import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { normalizeIngredientName } from '../../../src/domain/ingredients.ts';
import { authenticateRequest } from '../_shared/auth.ts';
import { createVisionAiProviderFromEnvironment } from '../_shared/providers/vision-ai.ts';
import {
  VisionProviderError,
  type VisionImageMimeType,
  type VisionProvider,
} from '../_shared/providers/vision.ts';
import { readBoundedBody, withAbort } from '../_shared/read-body.ts';
import { validateDecodedImage } from '../_shared/validate-image.ts';

const MAX_REQUEST_BYTES = 4_096;
const MAX_IMAGE_BYTES = 4_194_304;
const DEFAULT_HANDLER_TIMEOUT_MS = 20_000;
const CLEANUP_TIMEOUT_MS = 1_000;
const ALLOWED_MIME_TYPES = new Set<VisionImageMimeType>(['image/jpeg', 'image/png']);

const RecognitionRequestSchema = z.object({
  storagePath: z.string().trim().min(1).max(256),
}).strict();

const ProviderOutputSchema = z.object({
  candidates: z.array(z.object({
    confidence: z.number().min(0).max(1),
    name: z.string().trim().min(1).max(80),
  }).strict()).max(50),
}).passthrough();

const ScanRowSchema = z.object({ id: z.string().uuid() }).passthrough();

const corsHeaders = {
  'access-control-allow-headers': 'authorization, content-type, x-client-info, apikey',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-origin': '*',
};

export interface RecognitionCandidate {
  confidence: number;
  name: string;
}

export interface StoredImageMetadata {
  mimeType: unknown;
  size: unknown;
}

export interface AuthenticatedRecognitionContext {
  client: unknown;
  userId: string;
}

export interface RecognitionRepository {
  inspectImage(storagePath: string, signal: AbortSignal): Promise<StoredImageMetadata | null>;
  downloadImage(storagePath: string, signal: AbortSignal): Promise<Uint8Array>;
  createScan(storagePath: string, signal: AbortSignal): Promise<{ scanId: string }>;
  completeScan(
    scanId: string,
    candidates: RecognitionCandidate[],
    signal: AbortSignal,
  ): Promise<void>;
  failScan(scanId: string, signal: AbortSignal): Promise<void>;
}

export interface RecognitionQuota {
  reserve(): Promise<boolean>;
}

export interface RecognizeIngredientsDependencies {
  authenticate(
    request: Request,
    signal: AbortSignal,
  ): Promise<AuthenticatedRecognitionContext | null>;
  createRepository(context: AuthenticatedRecognitionContext): RecognitionRepository;
  createQuota(context: AuthenticatedRecognitionContext): RecognitionQuota;
  provider: VisionProvider;
  timeoutMs?: number;
}

type RecognitionErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_INPUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED';

const errorDetails: Record<RecognitionErrorCode, { message: string; status: number }> = {
  AUTH_REQUIRED: { message: 'Sign in to recognize ingredients.', status: 401 },
  INVALID_INPUT: { message: 'The photo request is invalid.', status: 400 },
  PROVIDER_UNAVAILABLE: { message: 'Photo recognition is temporarily unavailable.', status: 503 },
  RATE_LIMITED: { message: 'Too many photo requests. Try again shortly.', status: 429 },
};

class RecognitionFunctionError extends Error {
  constructor(readonly code: RecognitionErrorCode) {
    super(errorDetails[code].message);
    this.name = 'RecognitionFunctionError';
  }
}

function jsonHeaders() {
  return { ...corsHeaders, 'content-type': 'application/json' };
}

function errorResponse(code: RecognitionErrorCode): Response {
  const detail = errorDetails[code];
  return Response.json(
    { error: { code, message: detail.message } },
    { headers: jsonHeaders(), status: detail.status },
  );
}

async function parseRequest(request: Request, signal: AbortSignal): Promise<{ storagePath: string }> {
  let body: string;
  try {
    body = await readBoundedBody(
      request.body,
      request.headers.get('content-length'),
      MAX_REQUEST_BYTES,
      signal,
    );
  } catch {
    if (signal.aborted) throw new VisionProviderError('UNAVAILABLE');
    throw new RecognitionFunctionError('INVALID_INPUT');
  }

  try {
    const parsed = RecognitionRequestSchema.safeParse(JSON.parse(body));
    if (!parsed.success) throw new RecognitionFunctionError('INVALID_INPUT');
    return parsed.data;
  } catch (error) {
    if (error instanceof RecognitionFunctionError) throw error;
    throw new RecognitionFunctionError('INVALID_INPUT');
  }
}

function isOwnedStoragePath(storagePath: string, userId: string): boolean {
  const prefix = `${userId}/`;
  if (!storagePath.startsWith(prefix)) return false;
  const fileName = storagePath.slice(prefix.length);
  return fileName.length > 0 &&
    !fileName.includes('/') &&
    !fileName.includes('..') &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:jpe?g|png)$/u.test(fileName);
}

function validatedMimeType(value: unknown): VisionImageMimeType | null {
  return typeof value === 'string' && ALLOWED_MIME_TYPES.has(value as VisionImageMimeType)
    ? value as VisionImageMimeType
    : null;
}

function validatedCandidates(output: unknown): RecognitionCandidate[] {
  const parsed = ProviderOutputSchema.safeParse(output);
  if (!parsed.success) throw new VisionProviderError('INVALID_OUTPUT');
  const unique = new Map<string, RecognitionCandidate>();
  for (const candidate of parsed.data.candidates) {
    const normalized = normalizeIngredientName(candidate.name);
    const current = unique.get(normalized);
    if (!current || candidate.confidence > current.confidence) {
      unique.set(normalized, { confidence: candidate.confidence, name: candidate.name.trim() });
    }
  }
  return [...unique.values()];
}

export class SupabaseRecognitionRepository implements RecognitionRepository {
  constructor(private readonly client: SupabaseClient) {}

  async inspectImage(storagePath: string, signal: AbortSignal): Promise<StoredImageMetadata | null> {
    const separator = storagePath.lastIndexOf('/');
    const folder = storagePath.slice(0, separator);
    const fileName = storagePath.slice(separator + 1);
    const result = await this.client.storage.from('food-scans').list(folder, {
      limit: 10,
      search: fileName,
    }, { signal });
    if (result.error) throw new Error('IMAGE_METADATA_UNAVAILABLE');
    const object = result.data.find((candidate) => candidate.name === fileName);
    if (!object) return null;
    const metadata = object.metadata as Record<string, unknown> | null | undefined;
    return {
      mimeType: metadata?.mimetype ?? metadata?.contentType ?? metadata?.['content-type'],
      size: metadata?.size,
    };
  }

  async downloadImage(storagePath: string, signal: AbortSignal): Promise<Uint8Array> {
    const result = await this.client.storage.from('food-scans').download(storagePath, {}, { signal });
    if (result.error || !result.data) throw new Error('IMAGE_DOWNLOAD_FAILED');
    return new Uint8Array(await result.data.arrayBuffer());
  }

  async createScan(storagePath: string, signal: AbortSignal): Promise<{ scanId: string }> {
    const result = await this.client.from('photo_scans').insert({
      status: 'processing',
      storage_path: storagePath,
    }).select('id').abortSignal(signal).single();
    if (result.error) throw new Error('SCAN_CREATE_FAILED');
    const parsed = ScanRowSchema.safeParse(result.data);
    if (!parsed.success) throw new Error('SCAN_ID_INVALID');
    return { scanId: parsed.data.id };
  }

  async completeScan(
    scanId: string,
    candidates: RecognitionCandidate[],
    signal: AbortSignal,
  ): Promise<void> {
    const result = await this.client.from('photo_scans').update({
      recognition_result: { candidates },
      status: 'completed',
    }).eq('id', scanId).abortSignal(signal);
    if (result.error) throw new Error('SCAN_COMPLETE_FAILED');
  }

  async failScan(scanId: string, signal: AbortSignal): Promise<void> {
    const result = await this.client.from('photo_scans').update({ status: 'failed' })
      .eq('id', scanId)
      .abortSignal(signal);
    if (result.error) throw new Error('SCAN_FAIL_FAILED');
  }
}

export class SupabaseRecognitionQuota implements RecognitionQuota {
  constructor(private readonly client: Pick<SupabaseClient, 'rpc'>) {}

  async reserve(): Promise<boolean> {
    const { data, error } = await this.client.rpc('reserve_photo_recognition');
    if (error || typeof data !== 'boolean') throw new Error('QUOTA_UNAVAILABLE');
    return data;
  }
}

export function createRecognizeIngredientsHandler(dependencies: RecognizeIngredientsDependencies) {
  return async function handleRecognizeIngredients(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders, status: 204 });
    if (request.method !== 'POST') return errorResponse('INVALID_INPUT');

    let repository: RecognitionRepository | undefined;
    let scanId: string | undefined;
    const deadlineController = new AbortController();
    const deadline = setTimeout(
      () => deadlineController.abort(),
      dependencies.timeoutMs ?? DEFAULT_HANDLER_TIMEOUT_MS,
    );
    const signal = deadlineController.signal;
    try {
      const authenticated = await withAbort(dependencies.authenticate(request, signal), signal);
      if (!authenticated) throw new RecognitionFunctionError('AUTH_REQUIRED');

      const { storagePath } = await parseRequest(request, signal);
      if (!isOwnedStoragePath(storagePath, authenticated.userId)) {
        throw new RecognitionFunctionError('INVALID_INPUT');
      }
      if (!await withAbort(dependencies.createQuota(authenticated).reserve(), signal)) {
        throw new RecognitionFunctionError('RATE_LIMITED');
      }

      repository = dependencies.createRepository(authenticated);
      const scan = await withAbort(repository.createScan(storagePath, signal), signal);
      scanId = scan.scanId;
      const metadata = await withAbort(repository.inspectImage(storagePath, signal), signal);
      const mimeType = validatedMimeType(metadata?.mimeType);
      if (
        !metadata ||
        !mimeType ||
        typeof metadata.size !== 'number' ||
        !Number.isSafeInteger(metadata.size) ||
        metadata.size <= 0 ||
        metadata.size > MAX_IMAGE_BYTES
      ) {
        throw new RecognitionFunctionError('INVALID_INPUT');
      }

      const bytes = await withAbort(repository.downloadImage(storagePath, signal), signal);
      if (
        bytes.byteLength !== metadata.size ||
        bytes.byteLength > MAX_IMAGE_BYTES
      ) {
        throw new RecognitionFunctionError('INVALID_INPUT');
      }
      try {
        await validateDecodedImage(bytes, mimeType, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        throw new RecognitionFunctionError('INVALID_INPUT');
      }

      const providerOutput = await withAbort(
        dependencies.provider.recognize({ bytes, mimeType, signal }),
        signal,
      );
      const candidates = validatedCandidates(providerOutput);
      await withAbort(repository.completeScan(scan.scanId, candidates, signal), signal);
      return Response.json({ candidates, scanId: scan.scanId }, { headers: jsonHeaders(), status: 200 });
    } catch (error) {
      if (repository && scanId) {
        const cleanupController = new AbortController();
        const cleanupDeadline = setTimeout(() => cleanupController.abort(), CLEANUP_TIMEOUT_MS);
        try {
          await withAbort(
            repository.failScan(scanId, cleanupController.signal),
            cleanupController.signal,
          );
        } catch {
          // The response still fails closed if scan status persistence is unavailable.
        } finally {
          clearTimeout(cleanupDeadline);
        }
      }
      if (error instanceof RecognitionFunctionError) return errorResponse(error.code);
      if (error instanceof VisionProviderError && error.code === 'RATE_LIMITED') {
        return errorResponse('RATE_LIMITED');
      }
      return errorResponse('PROVIDER_UNAVAILABLE');
    } finally {
      clearTimeout(deadline);
    }
  };
}

const productionProvider: VisionProvider = {
  recognize: async (request) => await createVisionAiProviderFromEnvironment().recognize(request),
};

const productionHandler = createRecognizeIngredientsHandler({
  authenticate: authenticateRequest,
  createQuota: (context) => new SupabaseRecognitionQuota(context.client as SupabaseClient),
  createRepository: (context) => new SupabaseRecognitionRepository(context.client as SupabaseClient),
  provider: productionProvider,
});

interface DenoRuntime {
  serve(handler: (request: Request) => Promise<Response>): void;
}

const runtime = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && runtime) {
  runtime.serve(productionHandler);
}
