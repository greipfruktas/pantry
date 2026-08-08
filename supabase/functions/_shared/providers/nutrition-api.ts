import {
  BodyReadAbortedError,
  BodyTooLargeError,
  readBoundedBody,
  withAbort,
} from '../read-body.ts';
import {
  NutritionMatchSchema,
  NutritionProviderError,
  type NutritionMatch,
  type NutritionProvider,
} from './nutrition.ts';
import type { IngredientInput } from '../../../../src/domain/ingredients.ts';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 32_768;

export interface NutritionApiProviderOptions {
  apiKey: string;
  endpoint: string;
  fetcher?: typeof fetch;
  maxResponseBytes?: number;
  timeoutMs?: number;
}

export class NutritionApiProvider implements NutritionProvider {
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: NutritionApiProviderOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  async match(ingredient: IngredientInput): Promise<NutritionMatch | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await withAbort(this.fetcher(this.options.endpoint, {
        body: JSON.stringify({ ingredient }),
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: controller.signal,
      }), controller.signal);

      if (response.status === 404) {
        void response.body?.cancel().catch(() => undefined);
        return null;
      }
      if (!response.ok) {
        controller.abort();
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 429) throw new NutritionProviderError('RATE_LIMITED');
        throw new NutritionProviderError('UNAVAILABLE');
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
          throw new NutritionProviderError('INVALID_OUTPUT');
        }
        throw error;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new NutritionProviderError('INVALID_OUTPUT');
      }
      const parsed = NutritionMatchSchema.safeParse(payload);
      if (!parsed.success) throw new NutritionProviderError('INVALID_OUTPUT');
      return parsed.data;
    } catch (error) {
      if (error instanceof NutritionProviderError) throw error;
      if (error instanceof BodyReadAbortedError || controller.signal.aborted) {
        throw new NutritionProviderError('UNAVAILABLE');
      }
      throw new NutritionProviderError('UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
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

export function createNutritionApiProviderFromEnvironment(): NutritionProvider {
  const apiKey = readEnvironment('NUTRITION_API_KEY');
  const endpoint = readEnvironment('NUTRITION_API_URL');
  if (!apiKey || !endpoint) throw new NutritionProviderError('UNAVAILABLE');
  return new NutritionApiProvider({ apiKey, endpoint });
}
