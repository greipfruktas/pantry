import {
  RecipeProviderError,
  type RecipeProvider,
  type RecipeProviderRequest,
} from './recipe.ts';
import {
  BodyReadAbortedError,
  BodyTooLargeError,
  readBoundedBody,
  withAbort,
} from '../read-body.ts';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESPONSE_BYTES = 262_144;

export interface RecipeAiProviderOptions {
  apiKey: string;
  endpoint: string;
  fetcher?: typeof fetch;
  maxResponseBytes?: number;
  model?: string;
  timeoutMs?: number;
}

export class RecipeAiProvider implements RecipeProvider {
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: RecipeAiProviderOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  async generate(request: RecipeProviderRequest): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const response = await withAbort(this.fetcher(this.options.endpoint, {
        body: JSON.stringify({
          allowOptional: request.allowOptional,
          allergens: request.allergens,
          candidateCount: request.candidateCount,
          dietaryPreferenceIds: request.dietaryPreferenceIds,
          ingredients: request.available,
          model: this.options.model,
          requestedServings: request.requestedServings,
          responseSchema: {
            recipes: 'Exactly three strict GeneratedRecipe objects. Each recipe must include allergenComposition: { complete, contains }. Set complete=false whenever a branded, packaged, composite, sauce, confection, or otherwise ambiguous ingredient cannot be fully decomposed; contains must list every canonical allergen in all ingredients. Missing ingredients must use classification "optional".',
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
        if (response.status === 429) throw new RecipeProviderError('RATE_LIMITED');
        throw new RecipeProviderError('UNAVAILABLE');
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
          throw new RecipeProviderError('INVALID_OUTPUT');
        }
        throw error;
      }

      try {
        return JSON.parse(text);
      } catch {
        throw new RecipeProviderError('INVALID_OUTPUT');
      }
    } catch (error) {
      if (error instanceof RecipeProviderError) throw error;
      if (error instanceof BodyReadAbortedError || controller.signal.aborted) {
        throw new RecipeProviderError('UNAVAILABLE');
      }
      throw new RecipeProviderError('UNAVAILABLE');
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

export function createRecipeAiProviderFromEnvironment(): RecipeProvider {
  const apiKey = readEnvironment('RECIPE_AI_API_KEY');
  const endpoint = readEnvironment('RECIPE_AI_API_URL');
  if (!apiKey || !endpoint) throw new RecipeProviderError('UNAVAILABLE');
  return new RecipeAiProvider({ apiKey, endpoint, model: readEnvironment('RECIPE_AI_MODEL') });
}
