import {
  RecipeProviderError,
  type RecipeProvider,
  type RecipeProviderRequest,
} from './recipe.ts';

export interface RecipeAiProviderOptions {
  apiKey: string;
  endpoint: string;
  fetcher?: typeof fetch;
  model?: string;
}

export class RecipeAiProvider implements RecipeProvider {
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: RecipeAiProviderOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  async generate(request: RecipeProviderRequest): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(this.options.endpoint, {
        body: JSON.stringify({
          allowOptional: request.allowOptional,
          allergens: request.allergens,
          candidateCount: request.candidateCount,
          dietaryPreferenceIds: request.dietaryPreferenceIds,
          ingredients: request.available,
          model: this.options.model,
          requestedServings: request.requestedServings,
          responseSchema: {
            recipes: 'Exactly three strict GeneratedRecipe objects. Missing ingredients must use classification "optional".',
          },
        }),
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          'content-type': 'application/json',
        },
        method: 'POST',
      });
    } catch {
      throw new RecipeProviderError('UNAVAILABLE');
    }

    if (response.status === 429) throw new RecipeProviderError('RATE_LIMITED');
    if (!response.ok) throw new RecipeProviderError('UNAVAILABLE');

    try {
      return await response.json();
    } catch {
      throw new RecipeProviderError('UNAVAILABLE');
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
