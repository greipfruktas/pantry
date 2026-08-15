import { z } from 'zod';

import type { IngredientInput } from '@/src/domain/ingredients';
import { NutritionResultSchema, type NutritionResult } from '@/src/domain/nutrition';
import { GeneratedRecipeSchema, type GeneratedRecipe } from '@/src/domain/recipes';
import { supabase } from '@/src/lib/supabase';
import { FunctionApiError, functionErrorCode, functionTransportCode, withFunctionDeadline } from '@/src/lib/function-errors';

const GeneratedRecipeRowSchema = z.object({
  id: z.string().uuid(),
  recipe: z.unknown(),
}).strict();

function generatedEstimate(recipe: GeneratedRecipe): GeneratedRecipe {
  if (recipe.nutrition.status !== 'confirmed') return recipe;
  return {
    ...recipe,
    nutrition: { ...recipe.nutrition, status: 'estimated' },
  };
}

export async function loadGeneratedRecipe(recipeId: string): Promise<GeneratedRecipe> {
  const { data, error } = await supabase
    .from('generated_recipes')
    .select('id, recipe')
    .eq('id', recipeId)
    .single();
  if (error) throw new Error('RECIPE_UNAVAILABLE');

  const row = GeneratedRecipeRowSchema.safeParse(data);
  if (!row.success || typeof row.data.recipe !== 'object' || row.data.recipe === null) {
    throw new Error('RECIPE_UNAVAILABLE');
  }
  const parsed = GeneratedRecipeSchema.safeParse({ ...row.data.recipe, id: row.data.id });
  if (!parsed.success) throw new Error('RECIPE_UNAVAILABLE');
  return generatedEstimate(parsed.data);
}

export async function calculateRecipeNutrition(
  ingredients: IngredientInput[],
  servings: number,
): Promise<NutritionResult> {
  let result: Awaited<ReturnType<typeof supabase.functions.invoke>>;
  try {
    result = await withFunctionDeadline((signal) => supabase.functions.invoke('calculate-nutrition', {
      body: { ingredients, servings }, signal,
    }));
  } catch (error) { throw new FunctionApiError(functionTransportCode(error)); }
  const { data, error } = result;
  if (error) throw new FunctionApiError(
    await functionErrorCode(error, data) ?? functionTransportCode(error),
  );

  const parsed = NutritionResultSchema.safeParse(data);
  if (!parsed.success) throw new FunctionApiError('PROVIDER_UNAVAILABLE');
  return parsed.data;
}
