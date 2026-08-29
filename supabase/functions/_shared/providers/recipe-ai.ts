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

interface GroqChatCompletion {
  choices?: Array<{ message?: { content?: unknown } }>;
}

function groqRequestBody(request: RecipeProviderRequest, model: string | undefined): Record<string, unknown> {
  return {
    model,
    messages: [
      {
        role: 'system',
        content: 'Generate safe pantry recipes. Follow the supplied JSON schema exactly. Use only available ingredients, implicit water, and explicitly optional ingredients when allowed. Use g for solids, ml for liquids, and pcs only for countable foods such as eggs; never use cups, spoons, ounces, or other units. Declare complete canonical allergen composition for every recipe.',
      },
      {
        role: 'user',
        content: JSON.stringify({
          ingredients: request.available,
          servings: request.requestedServings,
          allowOptional: request.allowOptional,
          allergens: request.allergens,
          dietaryPreferences: request.dietaryPreferenceIds,
          candidateCount: 3,
        }),
      },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'pantry_recipe_candidates',
        strict: true,
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['recipes'],
          properties: {
            recipes: {
              type: 'array',
              minItems: 3,
              maxItems: 3,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['id', 'title', 'servings', 'ingredients', 'steps', 'nutrition', 'allergenComposition', 'excludedAllergens'],
                properties: {
                  id: { type: 'string', minLength: 1 },
                  title: { type: 'string', minLength: 1 },
                  servings: { type: 'number', exclusiveMinimum: 0 },
                  ingredients: {
                    type: 'array',
                    minItems: 1,
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['name', 'classification', 'amount', 'unit'],
                      properties: {
                        name: { type: 'string', minLength: 1 },
                        classification: { type: ['string', 'null'], enum: ['optional', null] },
                        amount: { type: ['number', 'null'], minimum: 0 },
                        unit: { type: ['string', 'null'], enum: ['g', 'ml', 'pcs', null] },
                      },
                    },
                  },
                  steps: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
                  nutrition: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['status', 'totals', 'perServing', 'unmatched'],
                    properties: {
                      status: { type: 'string', enum: ['incomplete'] },
                      totals: { type: 'null' },
                      perServing: { type: 'null' },
                      unmatched: { type: 'array', items: { type: 'integer', minimum: 0 } },
                    },
                  },
                  allergenComposition: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['complete', 'contains'],
                    properties: {
                      complete: { type: 'boolean' },
                      contains: { type: 'array', items: { type: 'string', minLength: 1 } },
                    },
                  },
                  excludedAllergens: { type: 'array', items: { type: 'string', minLength: 1 } },
                },
              },
            },
          },
        },
      },
    },
  };
}

function removeNullIngredientFields(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { recipes?: unknown }).recipes)) {
    return value;
  }

  const completion = value as { recipes: unknown[] };
  return {
    ...completion,
    recipes: completion.recipes.map((recipe) => {
      if (!recipe || typeof recipe !== 'object' || !Array.isArray((recipe as { ingredients?: unknown }).ingredients)) {
        return recipe;
      }

      const generatedRecipe = recipe as { ingredients: unknown[] };
      return {
        ...generatedRecipe,
        ingredients: generatedRecipe.ingredients.map((ingredient) => {
          if (!ingredient || typeof ingredient !== 'object' || Array.isArray(ingredient)) return ingredient;
          const normalizedIngredient = { ...ingredient } as Record<string, unknown>;
          for (const field of ['amount', 'unit', 'classification']) {
            if (normalizedIngredient[field] === null) delete normalizedIngredient[field];
          }
          return normalizedIngredient;
        }),
      };
    }),
  };
}

function parseGroqCompletion(value: unknown): unknown {
  const completion = value as GroqChatCompletion;
  const content = completion?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new RecipeProviderError('INVALID_OUTPUT');
  }

  try {
    return removeNullIngredientFields(JSON.parse(content));
  } catch {
    throw new RecipeProviderError('INVALID_OUTPUT');
  }
}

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
        body: JSON.stringify(groqRequestBody(request, this.options.model)),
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
        const envelope = JSON.parse(text) as unknown;
        return parseGroqCompletion(envelope);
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
