import { z } from 'zod';

import { GeneratedRecipeSchema, type GeneratedRecipe } from '@/src/domain/recipes';
import { supabase } from '@/src/lib/supabase';
import { functionErrorCode, functionTransportCode, withFunctionDeadline } from '@/src/lib/function-errors';
import type { CookDraft } from './CookScreen';

const GenerationResponseSchema = z.object({
  recipes: z.array(GeneratedRecipeSchema).length(3),
  requestId: z.string().min(1),
}).strict();

const GenerationErrorCodeSchema = z.enum([
  'AUTH_REQUIRED',
  'INVALID_INPUT',
  'NETWORK_UNAVAILABLE',
  'UNSAFE_RECIPE',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
]);

export interface GenerationResult {
  recipes: GeneratedRecipe[];
  requestId: string;
}

export class GenerationApiError extends Error {
  constructor(readonly code: z.infer<typeof GenerationErrorCodeSchema>) {
    super(code);
    this.name = 'GenerationApiError';
  }
}

export async function generateRecipes(draft: CookDraft): Promise<GenerationResult> {
  let result: Awaited<ReturnType<typeof supabase.functions.invoke>>;
  try {
    result = await withFunctionDeadline((signal) => supabase.functions.invoke('generate-recipes', {
      body: {
      allowOptional: draft.allowOptional,
      allergens: [],
      available: draft.ingredients.map(({ name }) => name),
      dietaryOverrideIds: draft.dietaryOverrideIds,
      requestedServings: draft.servings,
      },
      signal,
    }));
  } catch (error) {
    throw new GenerationApiError(functionTransportCode(error));
  }
  const { data, error } = result;

  if (error) {
    const parsedCode = await functionErrorCode(error, data) ?? functionTransportCode(error);
    const code = GenerationErrorCodeSchema.safeParse(parsedCode);
    throw new GenerationApiError(code.success ? code.data : 'PROVIDER_UNAVAILABLE');
  }

  const parsed = GenerationResponseSchema.safeParse(data);
  if (!parsed.success) throw new GenerationApiError('PROVIDER_UNAVAILABLE');
  return parsed.data;
}
