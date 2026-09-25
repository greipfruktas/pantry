import { GeneratedRecipeSchema, UserRecipeSchema, type GeneratedRecipe, type UserRecipe } from '@/src/domain/recipes';
import { NutritionResultSchema } from '@/src/domain/nutrition';
import type { Json } from '@/src/lib/supabase';
import { supabase } from '@/src/lib/supabase';
import { FunctionApiError, functionErrorCode, functionTransportCode, withFunctionDeadline } from '@/src/lib/function-errors';

export const RECIPE_CONFLICT = 'RECIPE_CONFLICT' as const;

export class RecipeRepositoryError extends Error {
  constructor(readonly code: typeof RECIPE_CONFLICT) {
    super(code);
    this.name = 'RecipeRepositoryError';
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }
  return String(error);
}

function throwRpcError(error: unknown): never {
  if (errorMessage(error).includes(RECIPE_CONFLICT)) {
    throw new RecipeRepositoryError(RECIPE_CONFLICT);
  }
  throw error instanceof Error ? error : new Error(errorMessage(error));
}

function parseRecipe(value: unknown): UserRecipe {
  const parsed = UserRecipeSchema.safeParse(value);
  if (!parsed.success) throw new Error('RECIPE_UNAVAILABLE');
  return parsed.data;
}

function parseRecipeList(value: unknown): UserRecipe[] {
  if (!Array.isArray(value)) throw new Error('RECIPE_UNAVAILABLE');
  return value.map(parseRecipe);
}

function editableSnapshot(recipe: UserRecipe): Json {
  return {
    id: recipe.id,
    ingredients: recipe.ingredients as Json,
    notes: recipe.notes,
    servings: recipe.servings,
    steps: recipe.steps,
    title: recipe.title,
  };
}

export async function recalculateUserRecipeNutrition(
  recipeId: string,
  version: number,
): Promise<UserRecipe> {
  let result: Awaited<ReturnType<typeof supabase.functions.invoke>>;
  try {
    result = await withFunctionDeadline((signal) => supabase.functions.invoke('calculate-nutrition', {
      body: { recipeId, version }, signal,
    }));
  } catch (error) { throw new FunctionApiError(functionTransportCode(error)); }
  const { data, error } = result;
  if (error) throw new FunctionApiError(
    await functionErrorCode(error, data) ?? functionTransportCode(error),
  );
  if (!NutritionResultSchema.safeParse(data).success) throw new FunctionApiError('PROVIDER_UNAVAILABLE');
  return await getUserRecipe(recipeId);
}

export async function getUserRecipe(recipeId: string): Promise<UserRecipe> {
  const { data, error } = await supabase.rpc('get_user_recipe', { recipe_id: recipeId });
  if (error) throwRpcError(error);
  return parseRecipe(data);
}

export async function saveGeneratedRecipe(input: { generatedRecipeId: string; recipe: GeneratedRecipe }): Promise<UserRecipe> {
  const { data, error } = await supabase.rpc('save_generated_recipe_snapshot', {
    edited_recipe: GeneratedRecipeSchema.parse(input.recipe),
    generated_recipe_id: input.generatedRecipeId,
  });
  if (error) throwRpcError(error);
  return parseRecipe(data);
}

export async function updateUserRecipe(recipe: UserRecipe, version: number): Promise<UserRecipe> {
  const parsed = UserRecipeSchema.parse(recipe);
  const { data, error } = await supabase.rpc('update_user_recipe', {
    expected_version: version,
    recipe: editableSnapshot(parsed),
  });
  if (error) throwRpcError(error);
  return parseRecipe(data);
}

export async function markCooked(recipeId: string): Promise<UserRecipe> {
  const { data, error } = await supabase.rpc('mark_recipe_cooked', { recipe_id: recipeId });
  if (error) throwRpcError(error);
  return parseRecipe(data);
}

export async function setFavorite(recipeId: string, favorite: boolean): Promise<UserRecipe> {
  const { data, error } = await supabase.rpc('set_recipe_favorite', { favorite, recipe_id: recipeId });
  if (error) throwRpcError(error);
  return parseRecipe(data);
}

export async function deleteUserRecipe(recipeId: string): Promise<void> {
  const { data, error } = await supabase.rpc('delete_user_recipe', { recipe_id: recipeId });
  if (error || data !== true) throw error ?? new Error('RECIPE_DELETE_FAILED');
}

export async function listHistory(): Promise<UserRecipe[]> {
  const { data, error } = await supabase.rpc('list_recipe_history', {});
  if (error) throwRpcError(error);
  return parseRecipeList(data);
}

export async function listFavorites(): Promise<UserRecipe[]> {
  const { data, error } = await supabase.rpc('list_favorite_recipes', {});
  if (error) throwRpcError(error);
  return parseRecipeList(data);
}

export const recipeRepository = {
  get: getUserRecipe,
  delete: deleteUserRecipe,
  listFavorites,
  listHistory,
  markCooked,
  recalculateUserRecipeNutrition,
  saveGeneratedRecipe,
  setFavorite,
  updateUserRecipe,
};
