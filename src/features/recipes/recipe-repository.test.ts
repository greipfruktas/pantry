import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import { supabase } from '@/src/lib/supabase';
import {
  listFavorites,
  listHistory,
  markCooked,
  saveGeneratedRecipe,
  setFavorite,
  updateUserRecipe,
} from './recipe-repository';

vi.mock('@/src/lib/supabase', () => ({
  supabase: { rpc: vi.fn() },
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

    await expect(saveGeneratedRecipe(saved.sourceGeneratedRecipeId!)).resolves.toEqual(saved);
    expect(supabase.rpc).toHaveBeenCalledWith('save_generated_recipe', {
      generated_recipe_id: saved.sourceGeneratedRecipeId,
    });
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
        nutrition: recipe.nutrition,
        servings: recipe.servings,
        steps: recipe.steps,
        title: 'My version',
      },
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
