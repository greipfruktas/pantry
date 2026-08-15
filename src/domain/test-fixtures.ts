import type { IngredientInput } from './ingredients.ts';
import type { GenerationRequest } from './generation.ts';
import type { GeneratedRecipe } from './recipes.ts';

type RecipeIngredientFixture = string | Partial<IngredientInput>;

export type RequestFixtureOverrides = Partial<GenerationRequest>;
export type RecipeFixtureOverrides = Omit<Partial<GeneratedRecipe>, 'ingredients'> & {
  calories?: number;
  ingredients?: RecipeIngredientFixture[];
};

export function requestFixture(overrides: RequestFixtureOverrides = {}): GenerationRequest {
  return {
    available: ['egg'],
    allergens: [],
    allowOptional: false,
    requestedServings: 2,
    dietaryOverrideIds: [],
    ...overrides,
  };
}

export function recipeFixture(overrides: RecipeFixtureOverrides = {}): GeneratedRecipe {
  const { calories = 500, ingredients = [{ name: 'egg', amount: 1, unit: 'each' }], ...recipeOverrides } = overrides;
  return {
    id: 'generated-1',
    title: 'Egg dish',
    servings: 2,
    ingredients: ingredients.map((ingredient) => typeof ingredient === 'string'
      ? { name: ingredient }
      : { name: 'egg', ...ingredient }),
    steps: ['Cook and serve.'],
    nutrition: {
      status: 'confirmed',
      totals: { calories, protein: 24, carbohydrates: 4, fat: 30 },
      perServing: { calories: calories / 2, protein: 12, carbohydrates: 2, fat: 15 },
      unmatched: [],
    },
    allergenComposition: { complete: true, contains: [] },
    excludedAllergens: [],
    ...recipeOverrides,
  };
}
