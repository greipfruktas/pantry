import type { GenerationRequest } from '../../../src/domain/generation.ts';
import { recipeFixture, requestFixture } from '../../../src/domain/test-fixtures.ts';
import type { GeneratedRecipe } from '../../../src/domain/recipes.ts';
import type { RecipeProvider, RecipeProviderRequest } from '../_shared/providers/recipe.ts';
import {
  createGenerateRecipesHandler,
  type AuthenticatedGenerationContext,
  type GenerationRepository,
} from '../generate-recipes/index.ts';

interface InvocationOptions {
  authenticated?: boolean;
  clientAllergens?: string[];
  dietaryPreferences?: string[];
  rateLimited?: boolean;
  storedAllergens?: string[];
}

interface PersistedGeneration {
  request: GenerationRequest;
  recipes: GeneratedRecipe[];
}

let persisted: PersistedGeneration[] = [];
let persistedRequestCount = 0;

class MemoryGenerationRepository implements GenerationRepository {
  constructor(private readonly options: InvocationOptions) {}

  async loadRestrictions() {
    return {
      allergens: this.options.storedAllergens ?? [],
      dietaryPreferenceIds: this.options.dietaryPreferences ?? [],
    };
  }

  async reserve(request: GenerationRequest) {
    if (this.options.rateLimited) return null;
    persistedRequestCount += 1;
    persisted.push({ request, recipes: [] });
    return { requestId: 'request-1' };
  }

  async persistRecipes(requestId: string, recipes: GeneratedRecipe[]) {
    const generation = persisted.find((candidate) => requestId === 'request-1' && candidate.recipes.length === 0);
    if (!generation) throw new Error('REQUEST_NOT_RESERVED');
    generation.recipes = recipes;
  }
}

export function providerReturning(title: string): RecipeProvider {
  const ingredient = title.split(/\s+/u)[0] || title;
  return {
    async generate(request) {
      return {
        recipes: Array.from({ length: request.candidateCount }, (_, index) => recipeFixture({
          id: `generated-${index + 1}`,
          ingredients: [ingredient],
          servings: request.requestedServings,
          title,
        })),
      };
    },
  };
}

export function providerReturningOutput(output: unknown): RecipeProvider {
  return { generate: async () => output };
}

export function recordingProvider(output: unknown) {
  const requests: RecipeProviderRequest[] = [];
  const provider: RecipeProvider = {
    async generate(request) {
      requests.push(request);
      return output;
    },
  };
  return { provider, requests };
}

export async function invokeGenerate(
  requestOverrides: Partial<GenerationRequest> = {},
  provider: RecipeProvider = providerReturning('egg bowls'),
  options: InvocationOptions = {},
): Promise<Response> {
  persisted = [];
  persistedRequestCount = 0;
  const storedAllergens = options.storedAllergens ?? requestOverrides.allergens ?? [];
  const request = requestFixture({ ...requestOverrides, allergens: options.clientAllergens ?? [] });
  const context: AuthenticatedGenerationContext = { userId: 'user-1', client: {} };
  const handler = createGenerateRecipesHandler({
    authenticate: async () => options.authenticated === false ? null : context,
    createRepository: () => new MemoryGenerationRepository({ ...options, storedAllergens }),
    provider,
  });

  return await handler(new Request('http://localhost/generate-recipes', {
    body: JSON.stringify(request),
    headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    method: 'POST',
  }));
}

export async function generatedRecipeCount(): Promise<number> {
  return persisted.reduce((total, generation) => total + generation.recipes.length, 0);
}

export async function generationRequestCount(): Promise<number> {
  return persistedRequestCount;
}

export function persistedGeneration(): PersistedGeneration | undefined {
  return persisted[0];
}
