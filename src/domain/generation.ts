import { z } from 'zod';

import { ingredientMatchesAllergen } from './allergens.ts';
import { isImplicitWater, normalizeIngredientName } from './ingredients.ts';
import { GeneratedRecipeSchema, type GeneratedRecipe } from './recipes.ts';

export const GenerationRequestSchema = z.object({
  available: z.array(z.string().trim().min(1)),
  allergens: z.array(z.string().trim().min(1)).default([]),
  allowOptional: z.boolean(),
  requestedServings: z.number().finite().positive(),
  dietaryOverrideIds: z.array(z.string().min(1)).default([]),
}).strict();

export type GenerationRequest = z.infer<typeof GenerationRequestSchema>;

export function validateRecipeCandidate(candidate: unknown, request: GenerationRequest): GeneratedRecipe {
  const parsedRequest = GenerationRequestSchema.parse(request);
  const recipe = GeneratedRecipeSchema.parse(candidate);
  const available = new Set(parsedRequest.available.map(normalizeIngredientName));

  if (parsedRequest.allergens.length > 0 && recipe.allergenComposition?.complete !== true) {
    throw new Error('ALLERGEN_COMPOSITION_UNKNOWN');
  }
  for (const declared of recipe.allergenComposition?.contains ?? []) {
    if (parsedRequest.allergens.some((allergen) => ingredientMatchesAllergen(declared, allergen))) {
      throw new Error(`ALLERGEN:${normalizeIngredientName(declared)}`);
    }
  }

  if (recipe.servings !== parsedRequest.requestedServings) {
    throw new Error(`SERVINGS_MISMATCH:${recipe.servings}`);
  }

  for (const ingredient of recipe.ingredients) {
    const normalizedName = normalizeIngredientName(ingredient.name);
    if (ingredient.unit && !['g', 'ml', 'pcs'].includes(ingredient.unit.toLowerCase())) {
      throw new Error(`UNSUPPORTED_GENERATED_UNIT:${ingredient.unit}`);
    }
    if (parsedRequest.allergens.some((allergen) => ingredientMatchesAllergen(normalizedName, allergen))) {
      throw new Error(`ALLERGEN:${normalizedName}`);
    }

    if (available.has(normalizedName) || isImplicitWater(normalizedName)) {
      continue;
    }

    if (parsedRequest.allowOptional && ingredient.classification === 'optional') {
      continue;
    }

    throw new Error(`UNAVAILABLE_INGREDIENT:${normalizedName}`);
  }

  return { ...recipe, excludedAllergens: parsedRequest.allergens };
}
