import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import { supabase } from '@/src/lib/supabase';
import {
  deleteUserRecipe,
  listFavorites,
  listHistory,
  markCooked,
  recalculateUserRecipeNutrition,
  saveGeneratedRecipe,
  setFavorite,
  updateUserRecipe,
} from './recipe-repository';

vi.mock('@/src/lib/supabase', () => ({
  supabase: { functions: { invoke: vi.fn() }, rpc: vi.fn() },
}));

function savedRecipe(overrides: Partial<UserRecipe> = {}): UserRecipe {
  return {
    ...recipeFixture({ id: '11111111-1111-4111-8111-111111111111' }),
    cookedAt: null,
    isFavorite: false,
    notes: null,
    sourceGeneratedRecipeId: '22222222-2222-4222-8222-222222222222',
    version: 0,
    ...overrides,
  };
}

describe('recipe repository', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves the persisted generated UUID through the atomic snapshot RPC', async () => {
    const saved = savedRecipe();
    vi.mocked(supabase.rpc).mockResolvedValue({ data: saved, error: null } as never);

    const edited = recipeFixture({ id: saved.sourceGeneratedRecipeId! });
    await expect(saveGeneratedRecipe({ generatedRecipeId: saved.sourceGeneratedRecipeId!, recipe: edited })).resolves.toEqual(saved);
    expect(supabase.rpc).toHaveBeenCalledWith('save_generated_recipe_snapshot', {
      edited_recipe: edited,
      generated_recipe_id: saved.sourceGeneratedRecipeId,
    });
  });

  it('deletes a saved recipe through its owner-derived RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: true, error: null } as never);
    await expect(deleteUserRecipe('saved-1')).resolves.toBeUndefined();
    expect(supabase.rpc).toHaveBeenCalledWith('delete_user_recipe', { recipe_id: 'saved-1' });
  });

  it('sends an editable snapshot with the expected version and returns the incremented version', async () => {
    const recipe = savedRecipe({ notes: 'Serve with toast.', title: 'My version' });
    const updated = { ...recipe, version: 1 };
    vi.mocked(supabase.rpc).mockResolvedValue({ data: updated, error: null } as never);

    await expect(updateUserRecipe(recipe, 0)).resolves.toEqual(updated);
    expect(supabase.rpc).toHaveBeenCalledWith('update_user_recipe', {
      expected_version: 0,
      recipe: {
        id: recipe.id,
        ingredients: recipe.ingredients,
        notes: 'Serve with toast.',
        servings: recipe.servings,
        steps: recipe.steps,
        title: 'My version',
      },
    });
  });

  it('recalculates through the authenticated Edge boundary and reloads only persisted nutrition', async () => {
    const updated = savedRecipe({
      nutrition: {
        status: 'confirmed',
        totals: { calories: 100, protein: 5, carbohydrates: 10, fat: 2 },
        perServing: { calories: 50, protein: 2.5, carbohydrates: 5, fat: 1 },
        unmatched: [],
      },
      version: 4,
    });
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: updated.nutrition,
      error: null,
    } as never);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: updated, error: null } as never);

    await expect(recalculateUserRecipeNutrition(updated.id, 4)).resolves.toEqual(updated);
    expect(supabase.functions.invoke).toHaveBeenCalledWith('calculate-nutrition', expect.objectContaining({
      body: { recipeId: updated.id, version: 4 },
      signal: expect.any(AbortSignal),
    }));
    expect(supabase.rpc).toHaveBeenCalledWith('get_user_recipe', { recipe_id: updated.id });
  });

  it('keeps trusted confirmed nutrition server-owned across a following non-material edit', async () => {
    const confirmed = savedRecipe({
      nutrition: {
        status: 'confirmed',
        totals: { calories: 100, protein: 5, carbohydrates: 10, fat: 2 },
        perServing: { calories: 50, protein: 2.5, carbohydrates: 5, fat: 1 },
        unmatched: [],
      },
      version: 4,
    });
    const renamed = { ...confirmed, notes: 'Keep the provider match.', title: 'Renamed', version: 5 };
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: confirmed.nutrition,
      error: null,
    } as never);
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: confirmed, error: null } as never)
      .mockResolvedValueOnce({ data: renamed, error: null } as never);

    const recalculated = await recalculateUserRecipeNutrition(confirmed.id, 4);
    await expect(updateUserRecipe({ ...recalculated, notes: renamed.notes, title: renamed.title }, 4))
      .resolves.toEqual(renamed);

    expect(supabase.rpc).toHaveBeenNthCalledWith(2, 'update_user_recipe', {
      expected_version: 4,
      recipe: expect.not.objectContaining({ nutrition: expect.anything() }),
    });
  });

  it('normalizes every stale update failure to the stable RECIPE_CONFLICT code', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { message: 'RECIPE_CONFLICT' },
    } as never);

    await expect(updateUserRecipe(savedRecipe(), 4)).rejects.toMatchObject({
      code: 'RECIPE_CONFLICT',
      message: 'RECIPE_CONFLICT',
    });
  });

  it('marks cooked, toggles favorites, and lists only their dedicated RPC projections', async () => {
    const cooked = savedRecipe({ cookedAt: '2026-08-08T09:00:00.000Z' });
    const favorite = { ...cooked, isFavorite: true };
    vi.mocked(supabase.rpc)
      .mockResolvedValueOnce({ data: cooked, error: null } as never)
      .mockResolvedValueOnce({ data: favorite, error: null } as never)
      .mockResolvedValueOnce({ data: [cooked], error: null } as never)
      .mockResolvedValueOnce({ data: [favorite], error: null } as never);

    await expect(markCooked(cooked.id)).resolves.toEqual(cooked);
    await expect(setFavorite(cooked.id, true)).resolves.toEqual(favorite);
    await expect(listHistory()).resolves.toEqual([cooked]);
    await expect(listFavorites()).resolves.toEqual([favorite]);

    expect(supabase.rpc).toHaveBeenNthCalledWith(1, 'mark_recipe_cooked', { recipe_id: cooked.id });
    expect(supabase.rpc).toHaveBeenNthCalledWith(2, 'set_recipe_favorite', {
      favorite: true,
      recipe_id: cooked.id,
    });
    expect(supabase.rpc).toHaveBeenNthCalledWith(3, 'list_recipe_history', {});
    expect(supabase.rpc).toHaveBeenNthCalledWith(4, 'list_favorite_recipes', {});
  });

  it('accepts PostgreSQL timestamptz offsets in cooked snapshots', async () => {
    const cooked = savedRecipe({ cookedAt: '2026-08-08T09:00:00+00:00' });
    vi.mocked(supabase.rpc).mockResolvedValue({ data: cooked, error: null } as never);

    await expect(markCooked(cooked.id)).resolves.toEqual(cooked);
  });
});
