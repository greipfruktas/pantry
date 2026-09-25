import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';

import {
  IngredientInputSchema,
  normalizeIngredientName,
  type IngredientInput,
} from '../../../src/domain/ingredients.ts';
import {
  calculateNutrition,
  NutritionResultSchema,
  type NutritionResult,
} from '../../../src/domain/nutrition.ts';
import { authenticateRequest } from '../_shared/auth.ts';
import {
  createNutritionApiProviderFromEnvironment,
} from '../_shared/providers/nutrition-api.ts';
import {
  NutritionProviderError,
  NutritionMatchSchema,
  type NutritionMatch,
  type NutritionProvider,
} from '../_shared/providers/nutrition.ts';
import { readBoundedBody } from '../_shared/read-body.ts';

const MAX_REQUEST_BYTES = 32_768;
const MAX_CONCURRENT_PROVIDER_LOOKUPS = 4;

const QuantifiedIngredientSchema = IngredientInputSchema.extend({
  amount: z.number().finite().positive(),
  unit: z.string().trim().min(1),
}).strict();

const DirectNutritionRequestSchema = z.object({
  ingredients: z.array(QuantifiedIngredientSchema).min(1).max(100),
  servings: z.number().finite().positive(),
}).strict();

const SavedNutritionRequestSchema = z.object({
  recipeId: z.string().uuid(),
  version: z.number().int().nonnegative(),
}).strict();

const NutritionRequestSchema = z.union([
  DirectNutritionRequestSchema,
  SavedNutritionRequestSchema,
]);

const SavedNutritionSourceSchema = z.object({
  ingredients: z.array(IngredientInputSchema).min(1).max(100),
  servings: z.number().finite().positive(),
  version: z.number().int().nonnegative(),
});

const corsHeaders = {
  'access-control-allow-headers': 'authorization, content-type, x-client-info, apikey',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-origin': '*',
};

type NutritionFunctionErrorCode = 'AUTH_REQUIRED' | 'INVALID_INPUT' | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED' | 'RECIPE_CONFLICT';

const errorDetails: Record<NutritionFunctionErrorCode, { message: string; status: number }> = {
  AUTH_REQUIRED: { message: 'Sign in to calculate nutrition.', status: 401 },
  INVALID_INPUT: { message: 'The nutrition request is invalid.', status: 400 },
  PROVIDER_UNAVAILABLE: { message: 'Nutrition calculation is temporarily unavailable.', status: 503 },
  RATE_LIMITED: { message: 'Too many nutrition requests. Try again shortly.', status: 429 },
  RECIPE_CONFLICT: { message: 'The recipe changed before nutrition could be saved.', status: 409 },
};

class NutritionFunctionError extends Error {
  constructor(readonly code: NutritionFunctionErrorCode) {
    super(code);
    this.name = 'NutritionFunctionError';
  }
}

export interface CalculateNutritionDependencies {
  authenticate(request: Request): Promise<AuthenticatedNutritionContext | null>;
  createQuota(context: AuthenticatedNutritionContext): NutritionQuota;
  createSavedRecipeStore?(context: AuthenticatedNutritionContext): SavedRecipeNutritionStore;
  provider: NutritionProvider;
}

export interface AuthenticatedNutritionContext {
  client: unknown;
  userId: string;
}

export interface NutritionQuota {
  reserve(lookupCount: number): Promise<boolean>;
}

export interface SavedRecipeNutritionSource {
  ingredients: IngredientInput[];
  servings: number;
  version: number;
}

export interface SavedRecipeNutritionPersistence {
  expectedVersion: number;
  matches: Array<NutritionMatch | null>;
  nutrition: NutritionResult;
  recipeId: string;
  userId: string;
}

export interface SavedRecipeNutritionStore {
  load(recipeId: string): Promise<SavedRecipeNutritionSource | null>;
  persist(input: SavedRecipeNutritionPersistence): Promise<boolean>;
}

interface RecipeRpcClient {
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
}

export class SupabaseSavedRecipeNutritionStore implements SavedRecipeNutritionStore {
  constructor(
    private readonly userClient: RecipeRpcClient,
    private readonly trustedClient: RecipeRpcClient,
    private readonly userId: string,
  ) {}

  async load(recipeId: string): Promise<SavedRecipeNutritionSource | null> {
    const { data, error } = await this.userClient.rpc('get_user_recipe', { recipe_id: recipeId });
    if (error) return null;
    const parsed = SavedNutritionSourceSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  }

  async persist(input: SavedRecipeNutritionPersistence): Promise<boolean> {
    const { data, error } = await this.trustedClient.rpc('persist_recipe_nutrition', {
      expected_version: input.expectedVersion,
      nutrition: input.nutrition,
      nutrition_matches: input.matches,
      owner_id: this.userId,
      recipe_id: input.recipeId,
    });
    return !error && data === true;
  }
}

interface NutritionQuotaClient {
  rpc(
    name: string,
    args: { input_lookup_count: number },
  ): Promise<{ data: unknown; error: unknown }>;
}

export class SupabaseNutritionQuota implements NutritionQuota {
  constructor(private readonly client: NutritionQuotaClient) {}

  async reserve(lookupCount: number): Promise<boolean> {
    const { data, error } = await this.client.rpc('reserve_nutrition_lookups', {
      input_lookup_count: lookupCount,
    });
    if (error || typeof data !== 'boolean') throw new Error('QUOTA_UNAVAILABLE');
    return data;
  }
}

function canonicalUnit(unit: string): string {
  return unit.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

function canonicalLookupKey(ingredient: IngredientInput): string {
  return JSON.stringify([
    normalizeIngredientName(ingredient.name),
    ingredient.amount,
    canonicalUnit(ingredient.unit ?? ''),
  ]);
}

function uniqueLookups(ingredients: IngredientInput[]) {
  const byKey = new Map<string, IngredientInput>();
  const sourceKeys = ingredients.map((ingredient) => {
    const key = canonicalLookupKey(ingredient);
    if (!byKey.has(key)) byKey.set(key, ingredient);
    return key;
  });
  return {
    sourceKeys,
    unique: [...byKey.entries()].map(([key, ingredient]) => ({ ingredient, key })),
  };
}

function isQuantifiedIngredient(ingredient: IngredientInput): boolean {
  return ingredient.amount !== undefined
    && ingredient.amount > 0
    && typeof ingredient.unit === 'string'
    && ingredient.unit.trim().length > 0;
}

async function mapWithConcurrency<Input, Output>(
  values: Input[],
  concurrency: number,
  transform: (value: Input) => Promise<Output>,
): Promise<Output[]> {
  const results = new Array<Output>(values.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (nextIndex < values.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await transform(values[index]!);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function jsonHeaders() {
  return { ...corsHeaders, 'content-type': 'application/json' };
}

function errorResponse(code: NutritionFunctionErrorCode): Response {
  const detail = errorDetails[code];
  return Response.json(
    { error: { code, message: detail.message } },
    { headers: jsonHeaders(), status: detail.status },
  );
}

async function parseNutritionRequest(request: Request): Promise<z.infer<typeof NutritionRequestSchema>> {
  let body: string;
  try {
    body = await readBoundedBody(
      request.body,
      request.headers.get('content-length'),
      MAX_REQUEST_BYTES,
    );
  } catch {
    throw new NutritionFunctionError('INVALID_INPUT');
  }

  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    throw new NutritionFunctionError('INVALID_INPUT');
  }
  const parsed = NutritionRequestSchema.safeParse(input);
  if (!parsed.success) throw new NutritionFunctionError('INVALID_INPUT');
  return parsed.data;
}

export function createCalculateNutritionHandler(dependencies: CalculateNutritionDependencies) {
  return async function handleCalculateNutrition(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders, status: 204 });
    if (request.method !== 'POST') return errorResponse('INVALID_INPUT');

    try {
      const authenticated = await dependencies.authenticate(request);
      if (!authenticated) throw new NutritionFunctionError('AUTH_REQUIRED');

      const input = await parseNutritionRequest(request);
      let ingredients: IngredientInput[];
      let servings: number;
      let savedRequest: z.infer<typeof SavedNutritionRequestSchema> | null = null;
      let savedStore: SavedRecipeNutritionStore | null = null;
      if ('recipeId' in input) {
        savedRequest = input;
        savedStore = dependencies.createSavedRecipeStore?.(authenticated) ?? null;
        if (!savedStore) throw new NutritionFunctionError('PROVIDER_UNAVAILABLE');
        const source = await savedStore.load(input.recipeId);
        if (!source || source.version !== input.version) {
          throw new NutritionFunctionError('RECIPE_CONFLICT');
        }
        ingredients = source.ingredients;
        servings = source.servings;
      } else {
        ingredients = input.ingredients;
        servings = input.servings;
      }

      const quantifiedIngredients = ingredients.filter(isQuantifiedIngredient);
      const { sourceKeys, unique } = uniqueLookups(quantifiedIngredients);
      const quota = dependencies.createQuota(authenticated);
      if (unique.length > 0 && !await quota.reserve(unique.length)) {
        throw new NutritionFunctionError('RATE_LIMITED');
      }

      const uniqueMatches = await mapWithConcurrency(
        unique,
        MAX_CONCURRENT_PROVIDER_LOOKUPS,
        async ({ ingredient }) => {
          try {
            return await dependencies.provider.match(ingredient);
          } catch (error) {
            if (error instanceof NutritionProviderError && error.code !== 'RATE_LIMITED') return null;
            throw error;
          }
        },
      );
      const matchesByKey = new Map(unique.map(({ key }, index) => [key, uniqueMatches[index]!]));
      const quantifiedMatches = sourceKeys.map((key) => matchesByKey.get(key) ?? null);
      let quantifiedIndex = 0;
      const matches = ingredients.map((ingredient) => {
        if (!isQuantifiedIngredient(ingredient)) return null;
        const match = quantifiedMatches[quantifiedIndex] ?? null;
        quantifiedIndex += 1;
        return match;
      });
      const validatedMatches = matches.map((match) => (
        match === null ? null : NutritionMatchSchema.parse(match)
      ));
      const result = NutritionResultSchema.parse(calculateNutrition(validatedMatches.map((match) => ({
        grams: match?.grams ?? 0,
        nutrients: match?.nutrients ?? null,
      })), servings));
      if (savedRequest && savedStore && !await savedStore.persist({
        expectedVersion: savedRequest.version,
        matches: validatedMatches,
        nutrition: result,
        recipeId: savedRequest.recipeId,
        userId: authenticated.userId,
      })) {
        throw new NutritionFunctionError('RECIPE_CONFLICT');
      }
      return Response.json(result, { headers: jsonHeaders(), status: 200 });
    } catch (error) {
      if (error instanceof NutritionFunctionError) return errorResponse(error.code);
      if (error instanceof NutritionProviderError && error.code === 'RATE_LIMITED') {
        return errorResponse('RATE_LIMITED');
      }
      return errorResponse('PROVIDER_UNAVAILABLE');
    }
  };
}

const productionProvider: NutritionProvider = {
  match: async (ingredient) => await createNutritionApiProviderFromEnvironment().match(ingredient),
};

function requiredEnvironmentValue(name: string): string {
  const denoValue = (globalThis as typeof globalThis & {
    Deno?: { env?: { get(key: string): string | undefined } };
  }).Deno?.env?.get(name);
  const value = denoValue ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function trustedNutritionClient(): RecipeRpcClient {
  return createClient(
    requiredEnvironmentValue('SUPABASE_URL'),
    requiredEnvironmentValue('SUPABASE_SERVICE_ROLE_KEY'),
    { auth: { autoRefreshToken: false, persistSession: false } },
  ) as unknown as RecipeRpcClient;
}

const productionHandler = createCalculateNutritionHandler({
  authenticate: authenticateRequest,
  createQuota: (context) => new SupabaseNutritionQuota(context.client as NutritionQuotaClient),
  createSavedRecipeStore: (context) => new SupabaseSavedRecipeNutritionStore(
    context.client as RecipeRpcClient,
    trustedNutritionClient(),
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
