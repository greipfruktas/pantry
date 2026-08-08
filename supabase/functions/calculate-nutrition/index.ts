import { z } from 'zod';

import { IngredientInputSchema } from '../../../src/domain/ingredients.ts';
import { calculateNutrition } from '../../../src/domain/nutrition.ts';
import { authenticateRequest } from '../_shared/auth.ts';
import {
  createNutritionApiProviderFromEnvironment,
} from '../_shared/providers/nutrition-api.ts';
import {
  NutritionProviderError,
  type NutritionProvider,
} from '../_shared/providers/nutrition.ts';
import { readBoundedBody } from '../_shared/read-body.ts';

const MAX_REQUEST_BYTES = 32_768;

const QuantifiedIngredientSchema = IngredientInputSchema.extend({
  amount: z.number().finite().positive(),
  unit: z.string().trim().min(1),
}).strict();

const NutritionRequestSchema = z.object({
  ingredients: z.array(QuantifiedIngredientSchema).min(1).max(100),
  servings: z.number().finite().positive(),
}).strict();

const corsHeaders = {
  'access-control-allow-headers': 'authorization, content-type, x-client-info, apikey',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-origin': '*',
};

type NutritionFunctionErrorCode = 'AUTH_REQUIRED' | 'INVALID_INPUT' | 'PROVIDER_UNAVAILABLE' | 'RATE_LIMITED';

const errorDetails: Record<NutritionFunctionErrorCode, { message: string; status: number }> = {
  AUTH_REQUIRED: { message: 'Sign in to calculate nutrition.', status: 401 },
  INVALID_INPUT: { message: 'The nutrition request is invalid.', status: 400 },
  PROVIDER_UNAVAILABLE: { message: 'Nutrition calculation is temporarily unavailable.', status: 503 },
  RATE_LIMITED: { message: 'Too many nutrition requests. Try again shortly.', status: 429 },
};

class NutritionFunctionError extends Error {
  constructor(readonly code: NutritionFunctionErrorCode) {
    super(code);
    this.name = 'NutritionFunctionError';
  }
}

export interface CalculateNutritionDependencies {
  authenticate(request: Request): Promise<AuthenticatedNutritionContext | null>;
  provider: NutritionProvider;
}

export interface AuthenticatedNutritionContext {
  client: unknown;
  userId: string;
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
      const matches = await Promise.all(input.ingredients.map((ingredient) => (
        dependencies.provider.match(ingredient)
      )));
      const result = calculateNutrition(matches.map((match) => ({
        grams: match?.grams ?? 0,
        nutrients: match?.nutrients ?? null,
      })), input.servings);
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

const productionHandler = createCalculateNutritionHandler({
  authenticate: authenticateRequest,
  provider: productionProvider,
});

interface DenoRuntime {
  serve(handler: (request: Request) => Promise<Response>): void;
}

const deno = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && deno) {
  deno.serve(productionHandler);
}
