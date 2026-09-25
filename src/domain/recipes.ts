import { z } from 'zod';

import { IngredientInputSchema } from './ingredients.ts';
import { NutritionResultSchema, scaleDecimal, type NutritionResult, type NutrientTotals } from './nutrition.ts';

export const GeneratedRecipeSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1),
  servings: z.number().finite().positive(),
  ingredients: z.array(IngredientInputSchema).min(1),
  steps: z.array(z.string().trim().min(1)).min(1),
  nutrition: NutritionResultSchema,
  allergenComposition: z.object({
    complete: z.boolean(),
    contains: z.array(z.string().trim().min(1)),
  }).strict().optional(),
  excludedAllergens: z.array(z.string().trim().min(1)).default([]),
}).strict();

export type GeneratedRecipe = z.infer<typeof GeneratedRecipeSchema>;

export const UserRecipeSchema = GeneratedRecipeSchema.extend({
  sourceGeneratedRecipeId: z.string().min(1).nullable(),
  version: z.number().int().nonnegative(),
  cookedAt: z.string().datetime({ offset: true }).nullable(),
  isFavorite: z.boolean(),
  notes: z.string().nullable(),
}).strict();

export type UserRecipe = z.infer<typeof UserRecipeSchema>;

function scaleTotals(totals: NutrientTotals, requestedServings: number, baseServings: number): NutrientTotals {
  return {
    calories: scaleDecimal(totals.calories, requestedServings, baseServings),
    protein: scaleDecimal(totals.protein, requestedServings, baseServings),
    carbohydrates: scaleDecimal(totals.carbohydrates, requestedServings, baseServings),
    fat: scaleDecimal(totals.fat, requestedServings, baseServings),
  };
}

function scaleNutrition(nutrition: NutritionResult, requestedServings: number, baseServings: number): NutritionResult {
  if (nutrition.status === 'incomplete') {
    return nutrition;
  }

  const totals = scaleTotals(nutrition.totals, requestedServings, baseServings);
  return {
    status: nutrition.status,
    totals,
    perServing: {
      calories: scaleDecimal(totals.calories, 1, requestedServings),
      protein: scaleDecimal(totals.protein, 1, requestedServings),
      carbohydrates: scaleDecimal(totals.carbohydrates, 1, requestedServings),
      fat: scaleDecimal(totals.fat, 1, requestedServings),
    },
    unmatched: nutrition.unmatched,
  };
}

export function scaleRecipe(recipe: GeneratedRecipe, servings: number): GeneratedRecipe {
  const parsedRecipe = GeneratedRecipeSchema.parse(recipe);
  if (!Number.isFinite(servings) || servings <= 0) {
    throw new Error('INVALID_SERVINGS');
  }

  const baseServings = parsedRecipe.servings;
  return {
    ...parsedRecipe,
    servings,
    ingredients: parsedRecipe.ingredients.map((ingredient) => ({
      ...ingredient,
      amount: ingredient.amount === undefined
        ? undefined
        : scaleDecimal(ingredient.amount, servings, baseServings),
    })),
    nutrition: scaleNutrition(parsedRecipe.nutrition, servings, baseServings),
  };
}
