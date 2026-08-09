import {
  BodyReadAbortedError,
  BodyTooLargeError,
  readBoundedBody,
  withAbort,
} from '../read-body.ts';
import {
  VisionProviderError,
  type VisionProvider,
  type VisionProviderRequest,
} from './vision.ts';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESPONSE_BYTES = 65_536;
const BASE64_CHUNK_BYTES = 32_766;

export interface VisionAiProviderOptions {
  apiKey: string;
  endpoint: string;
  fetcher?: typeof fetch;
  maxResponseBytes?: number;
  model?: string;
  timeoutMs?: number;
}

function encodeBase64(bytes: Uint8Array): string {
  let encoded = '';
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_CHUNK_BYTES) {
    const chunk = bytes.subarray(offset, offset + BASE64_CHUNK_BYTES);
    encoded += btoa(String.fromCharCode(...chunk));
  }
  return encoded;
}

export class VisionAiProvider implements VisionProvider {
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: VisionAiProviderOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  async recognize(request: VisionProviderRequest): Promise<unknown> {
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort();
    if (request.signal?.aborted) controller.abort();
    request.signal?.addEventListener('abort', abortFromCaller, { once: true });
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await withAbort(this.fetcher(this.options.endpoint, {
        body: JSON.stringify({
          image: {
            data: encodeBase64(request.bytes),
            mimeType: request.mimeType,
          },
          model: this.options.model,
          responseSchema: {
            candidates: 'An array of ingredient names and confidence numbers from 0 to 1.',
          },
        }),
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: controller.signal,
      }), controller.signal);

      if (!response.ok) {
        controller.abort();
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 429) throw new VisionProviderError('RATE_LIMITED');
        throw new VisionProviderError('UNAVAILABLE');
      }

      let text: string;
      try {
        text = await readBoundedBody(
          response.body,
          response.headers.get('content-length'),
          this.options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
          controller.signal,
        );
      } catch (error) {
        if (error instanceof BodyTooLargeError) {
          controller.abort();
          throw new VisionProviderError('INVALID_OUTPUT');
        }
        throw error;
      }

      try {
        return JSON.parse(text);
      } catch {
        throw new VisionProviderError('INVALID_OUTPUT');
      }
    } catch (error) {
      if (error instanceof VisionProviderError) throw error;
      if (error instanceof BodyReadAbortedError || controller.signal.aborted) {
        throw new VisionProviderError('UNAVAILABLE');
      }
      throw new VisionProviderError('UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener('abort', abortFromCaller);
    }
  }
}

interface EnvironmentReader {
  get(name: string): string | undefined;
}

function readEnvironment(name: string): string | undefined {
  const denoEnvironment = (globalThis as typeof globalThis & { Deno?: { env?: EnvironmentReader } }).Deno?.env;
  return denoEnvironment?.get(name) ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
}

export function createVisionAiProviderFromEnvironment(): VisionProvider {
  const apiKey = readEnvironment('VISION_AI_API_KEY');
  const endpoint = readEnvironment('VISION_AI_API_URL');
  if (!apiKey || !endpoint) throw new VisionProviderError('UNAVAILABLE');
  return new VisionAiProvider({
    apiKey,
    endpoint,
    model: readEnvironment('VISION_AI_MODEL'),
  });
}
