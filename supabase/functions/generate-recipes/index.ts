import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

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
import { readBoundedBody } from '../_shared/read-body.ts';
import {
  ProviderOutputValidationError,
  validateProviderRecipeOutput,
} from '../_shared/validate-recipe.ts';

const MAX_REQUEST_BYTES = 32_768;
const MAX_AVAILABLE_INGREDIENTS = 100;
const PROVIDER_ATTEMPTS = 3;

const PersistedRecipeRowsSchema = z.array(z.object({
  estimate_metadata: z.object({
    correlation_index: z.number().int().min(0).max(2),
  }).passthrough(),
  id: z.string().uuid(),
}).passthrough()).length(3);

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
  persistRecipes(requestId: string, recipes: GeneratedRecipe[]): Promise<GeneratedRecipe[]>;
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

export class SupabaseGenerationRepository implements GenerationRepository {
  constructor(
    private readonly client: SupabaseClient,
    private readonly trustedClient: SupabaseClient = client,
    private readonly userId?: string,
  ) {}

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

  async persistRecipes(requestId: string, recipes: GeneratedRecipe[]): Promise<GeneratedRecipe[]> {
    const recipesResult = await this.trustedClient.from('generated_recipes').insert(
      recipes.map((recipe, correlationIndex) => ({
        estimate_metadata: {
          correlation_index: correlationIndex,
          nutrition_status: recipe.nutrition.status,
          provider_recipe_id: recipe.id,
        },
        generation_request_id: requestId,
        recipe,
        ...(this.userId ? { user_id: this.userId } : {}),
      })),
    ).select('id, estimate_metadata');
    if (recipesResult.error) throw new Error('RECIPE_PERSIST_FAILED');

    const parsedRows = PersistedRecipeRowsSchema.safeParse(recipesResult.data);
    if (!parsedRows.success) throw new Error('RECIPE_IDENTITY_FAILED');
    const idsByIndex = new Map<number, string>();
    const uniqueIds = new Set<string>();
    for (const row of parsedRows.data) {
      const index = row.estimate_metadata.correlation_index;
      if (idsByIndex.has(index) || uniqueIds.has(row.id)) throw new Error('RECIPE_IDENTITY_FAILED');
      idsByIndex.set(index, row.id);
      uniqueIds.add(row.id);
    }
    if (idsByIndex.size !== recipes.length) throw new Error('RECIPE_IDENTITY_FAILED');
    return recipes.map((recipe, index) => ({ ...recipe, id: idsByIndex.get(index)! }));
  }
}

function jsonHeaders() {
  return { ...corsHeaders, 'content-type': 'application/json' };
}

async function parseGenerationRequest(request: Request): Promise<GenerationRequest> {
  let body: string;
  try {
    body = await readBoundedBody(
      request.body,
      request.headers.get('content-length'),
      MAX_REQUEST_BYTES,
    );
  } catch {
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
    try {
      const output = await provider.generate({
        ...request,
        candidateCount: 3,
        dietaryPreferenceIds,
      });
      return validateProviderRecipeOutput(output, request);
    } catch (error) {
      const invalidOutput = error instanceof ProviderOutputValidationError ||
        (error instanceof RecipeProviderError && error.code === 'INVALID_OUTPUT');
      if (!invalidOutput) throw error;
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
      const persistedRecipes = await repository.persistRecipes(reservation.requestId, recipes);
      return Response.json({ recipes: persistedRecipes, requestId: reservation.requestId }, { headers: jsonHeaders(), status: 200 });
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

function trustedClient(): SupabaseClient {
  const runtime = (globalThis as typeof globalThis & { Deno?: { env?: { get(name: string): string | undefined } } }).Deno;
  const url = runtime?.env?.get('SUPABASE_URL')
    ?? (typeof process !== 'undefined' ? process.env.SUPABASE_URL : undefined);
  const key = runtime?.env?.get('SUPABASE_SERVICE_ROLE_KEY')
    ?? (typeof process !== 'undefined' ? process.env.SUPABASE_SERVICE_ROLE_KEY : undefined);
  if (!url || !key) throw new Error('Missing trusted generation persistence configuration');
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

const productionHandler = createGenerateRecipesHandler({
  authenticate: authenticateRequest,
  createRepository: (context) => new SupabaseGenerationRepository(
    context.client as SupabaseClient,
    trustedClient(),
    context.userId,
  ),
  provider: productionProvider,
});

interface DenoRuntime {
  serve(handler: (request: Request) => Promise<Response>): void;
}

const deno = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && deno) {
  deno.serve(productionHandler);
}
