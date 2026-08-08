import { z } from 'zod';

import type { IngredientInput } from '../../../../src/domain/ingredients.ts';
import { NutrientTotalsSchema } from '../../../../src/domain/nutrition.ts';

export const NutritionMatchSchema = z.object({
  grams: z.number().finite().nonnegative(),
  nutrients: NutrientTotalsSchema,
  sourceId: z.string().trim().min(1),
  sourceName: z.string().trim().min(1),
}).strict();

export type NutritionMatch = z.infer<typeof NutritionMatchSchema>;

export interface NutritionProvider {
  match(ingredient: IngredientInput): Promise<NutritionMatch | null>;
}

export type NutritionProviderErrorCode = 'INVALID_OUTPUT' | 'RATE_LIMITED' | 'UNAVAILABLE';

export class NutritionProviderError extends Error {
  constructor(readonly code: NutritionProviderErrorCode) {
    super(code);
    this.name = 'NutritionProviderError';
  }
}
