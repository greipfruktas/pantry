import type { SupabaseClient } from '@supabase/supabase-js';

import {
  GenerationRequestSchema,
  type GenerationRequest,
} from '../../../src/domain/generation.ts';
import { normalizeIngredientName } from '../../../src/domain/ingredients.ts';
import type { GeneratedRecipe } from '../../../src/domain/recipes.ts';
import { authenticateRequest } from '../_shared/auth.ts';
import { errorResponse, GenerationFunctionError } from '../_shared/errors.ts';
import { createRecipeAiProviderFromEnvironment } from '../_shared/providers/recipe-ai.ts';
import { RecipeProviderError, type RecipeProvider } from '../_shared/providers/recipe.ts';
import {
  ProviderOutputValidationError,
  validateProviderRecipeOutput,
} from '../_shared/validate-recipe.ts';

const MAX_REQUEST_BYTES = 32_768;
const MAX_AVAILABLE_INGREDIENTS = 100;
const PROVIDER_ATTEMPTS = 3;

const corsHeaders = {
  'access-control-allow-headers': 'authorization, content-type, x-client-info, apikey',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-origin': '*',
};

export interface AuthenticatedGenerationContext {
  client: unknown;
  userId: string;
}

export interface StoredRestrictions {
  allergens: string[];
  dietaryPreferenceIds: string[];
}

export interface GenerationRepository {
  loadRestrictions(): Promise<StoredRestrictions>;
  reserve(
    request: GenerationRequest,
    dietaryPreferenceIds: string[],
  ): Promise<{ requestId: string } | null>;
  persistRecipes(requestId: string, recipes: GeneratedRecipe[]): Promise<void>;
}

export interface GenerateRecipesDependencies {
  authenticate(request: Request): Promise<AuthenticatedGenerationContext | null>;
  createRepository(context: AuthenticatedGenerationContext): GenerationRepository;
  provider: RecipeProvider;
}

interface AllergyRow {
  normalized_name: unknown;
}

interface DietaryRow {
  preference: unknown;
}

class SupabaseGenerationRepository implements GenerationRepository {
  constructor(private readonly client: SupabaseClient) {}

  async loadRestrictions(): Promise<StoredRestrictions> {
    const [allergyResult, dietaryResult] = await Promise.all([
      this.client.from('allergy_exclusions').select('normalized_name'),
      this.client.from('dietary_preferences').select('preference').eq('enabled', true),
    ]);
    if (allergyResult.error || dietaryResult.error) throw new Error('RESTRICTIONS_UNAVAILABLE');

    const allergyRows = (allergyResult.data ?? []) as AllergyRow[];
    const dietaryRows = (dietaryResult.data ?? []) as DietaryRow[];
    return {
      allergens: allergyRows
        .map(({ normalized_name }) => normalized_name)
        .filter((value): value is string => typeof value === 'string'),
      dietaryPreferenceIds: dietaryRows
        .map(({ preference }) => preference)
        .filter((value): value is string => typeof value === 'string'),
    };
  }

  async reserve(
    request: GenerationRequest,
    dietaryPreferenceIds: string[],
  ): Promise<{ requestId: string } | null> {
    const result = await this.client.rpc('reserve_generation_request', {
      input_allow_optional: request.allowOptional,
      input_dietary_preferences: dietaryPreferenceIds,
      input_ingredients: request.available,
      input_restrictions: request.allergens,
      input_servings: request.requestedServings,
    });
    if (result.error) throw new Error('REQUEST_RESERVATION_FAILED');
    if (typeof result.data !== 'string' || !result.data) return null;
    return { requestId: result.data };
  }

  async persistRecipes(requestId: string, recipes: GeneratedRecipe[]): Promise<void> {
    const recipesResult = await this.client.from('generated_recipes').insert(
      recipes.map((recipe) => ({
        estimate_metadata: { nutrition_status: recipe.nutrition.status },
        generation_request_id: requestId,
        recipe,
      })),
    );
    if (recipesResult.error) throw new Error('RECIPE_PERSIST_FAILED');
  }
}

function jsonHeaders() {
  return { ...corsHeaders, 'content-type': 'application/json' };
}

async function parseGenerationRequest(request: Request): Promise<GenerationRequest> {
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    throw new GenerationFunctionError('INVALID_INPUT');
  }

  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES) {
    throw new GenerationFunctionError('INVALID_INPUT');
  }

  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    throw new GenerationFunctionError('INVALID_INPUT');
  }
  const parsed = GenerationRequestSchema.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.available.length === 0 ||
    parsed.data.available.length > MAX_AVAILABLE_INGREDIENTS
  ) {
    throw new GenerationFunctionError('INVALID_INPUT');
  }
  return parsed.data;
}

function mergedAllergens(clientAllergens: string[], storedAllergens: string[]): string[] {
  const merged = new Map<string, string>();
  for (const allergen of [...storedAllergens, ...clientAllergens]) {
    const normalized = normalizeIngredientName(allergen);
    if (normalized) merged.set(normalized, normalized);
  }
  return [...merged.values()];
}

function effectiveDietaryPreferences(stored: string[], overrides: string[]): string[] {
  const overridden = new Set(overrides.map(normalizeIngredientName));
  return [...new Map(
    stored
      .map(normalizeIngredientName)
      .filter((preference) => preference && !overridden.has(preference))
      .map((preference) => [preference, preference]),
  ).values()];
}

async function validatedCandidates(
  provider: RecipeProvider,
  request: GenerationRequest,
  dietaryPreferenceIds: string[],
): Promise<GeneratedRecipe[]> {
  for (let attempt = 0; attempt < PROVIDER_ATTEMPTS; attempt += 1) {
    const output = await provider.generate({
      ...request,
      candidateCount: 3,
      dietaryPreferenceIds,
    });
    try {
      return validateProviderRecipeOutput(output, request);
    } catch (error) {
      if (!(error instanceof ProviderOutputValidationError)) throw error;
      if (attempt === PROVIDER_ATTEMPTS - 1) {
        throw new GenerationFunctionError('UNSAFE_RECIPE');
      }
    }
  }
  throw new GenerationFunctionError('UNSAFE_RECIPE');
}

export function createGenerateRecipesHandler(dependencies: GenerateRecipesDependencies) {
  return async function handleGenerateRecipes(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders, status: 204 });
    if (request.method !== 'POST') return errorResponse('INVALID_INPUT', jsonHeaders());

    try {
      const authenticated = await dependencies.authenticate(request);
      if (!authenticated) throw new GenerationFunctionError('AUTH_REQUIRED');

      const input = await parseGenerationRequest(request);
      const repository = dependencies.createRepository(authenticated);
      const storedRestrictions = await repository.loadRestrictions();

      const effectiveRequest: GenerationRequest = {
        ...input,
        allergens: mergedAllergens(input.allergens, storedRestrictions.allergens),
      };
      const dietaryPreferenceIds = effectiveDietaryPreferences(
        storedRestrictions.dietaryPreferenceIds,
        input.dietaryOverrideIds,
      );
      const reservation = await repository.reserve(effectiveRequest, dietaryPreferenceIds);
      if (!reservation) throw new GenerationFunctionError('RATE_LIMITED');
      const recipes = await validatedCandidates(
        dependencies.provider,
        effectiveRequest,
        dietaryPreferenceIds,
      );
      await repository.persistRecipes(reservation.requestId, recipes);
      return Response.json({ recipes, requestId: reservation.requestId }, { headers: jsonHeaders(), status: 200 });
    } catch (error) {
      if (error instanceof GenerationFunctionError) {
        return errorResponse(error.code, jsonHeaders());
      }
      if (error instanceof RecipeProviderError && error.code === 'RATE_LIMITED') {
        return errorResponse('RATE_LIMITED', jsonHeaders());
      }
      return errorResponse('PROVIDER_UNAVAILABLE', jsonHeaders());
    }
  };
}

const productionProvider: RecipeProvider = {
  generate: async (request) => await createRecipeAiProviderFromEnvironment().generate(request),
};

const productionHandler = createGenerateRecipesHandler({
  authenticate: authenticateRequest,
  createRepository: (context) => new SupabaseGenerationRepository(context.client as SupabaseClient),
  provider: productionProvider,
});

interface DenoRuntime {
  serve(handler: (request: Request) => Promise<Response>): void;
}

const deno = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && deno) {
  deno.serve(productionHandler);
}
