import { z } from 'zod';

import { GeneratedRecipeSchema, type GeneratedRecipe } from '@/src/domain/recipes';
import { supabase } from '@/src/lib/supabase';
import type { CookDraft } from './CookScreen';

const GenerationResponseSchema = z.object({
  recipes: z.array(GeneratedRecipeSchema).length(3),
  requestId: z.string().min(1),
}).strict();

const GenerationErrorCodeSchema = z.enum([
  'AUTH_REQUIRED',
  'INVALID_INPUT',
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

async function errorPayload(error: unknown, data: unknown): Promise<unknown> {
  if (data) return data;
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      return await context.json();
    } catch {
      return null;
    }
  }
  return null;
}

export async function generateRecipes(draft: CookDraft): Promise<GenerationResult> {
  const { data, error } = await supabase.functions.invoke('generate-recipes', {
    body: {
      allowOptional: draft.allowOptional,
      allergens: [],
      available: draft.ingredients.map(({ name }) => name),
      dietaryOverrideIds: draft.dietaryOverrideIds,
      requestedServings: draft.servings,
    },
  });

  if (error) {
    const payload = await errorPayload(error, data);
    const code = GenerationErrorCodeSchema.safeParse(
      (payload as { error?: { code?: unknown } } | null)?.error?.code,
    );
    throw new GenerationApiError(code.success ? code.data : 'PROVIDER_UNAVAILABLE');
  }

  const parsed = GenerationResponseSchema.safeParse(data);
  if (!parsed.success) throw new GenerationApiError('PROVIDER_UNAVAILABLE');
  return parsed.data;
}
