import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import { calculateRecipeNutrition, loadGeneratedRecipe } from './recipe-detail-api';
import { userFacingError } from '@/src/lib/error-copy';

const supabaseDouble = vi.hoisted(() => ({
  eq: vi.fn(),
  from: vi.fn(),
  invoke: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
}));

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    from: supabaseDouble.from,
    functions: { invoke: supabaseDouble.invoke },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  supabaseDouble.from.mockReturnValue({ select: supabaseDouble.select });
  supabaseDouble.select.mockReturnValue({ eq: supabaseDouble.eq });
  supabaseDouble.eq.mockReturnValue({ single: supabaseDouble.single });
});

describe('recipe detail API', () => {
  it('loads the owned persisted row and treats its database ID as recipe identity', async () => {
    const persistedId = '11111111-1111-4111-8111-111111111111';
    supabaseDouble.single.mockResolvedValue({
      data: {
        id: persistedId,
        recipe: recipeFixture({ id: 'provider-recipe-id' }),
      },
      error: null,
    });

    const recipe = await loadGeneratedRecipe(persistedId);

    expect(supabaseDouble.from).toHaveBeenCalledWith('generated_recipes');
    expect(supabaseDouble.eq).toHaveBeenCalledWith('id', persistedId);
    expect(recipe.id).toBe(persistedId);
    expect(recipe.nutrition.status).toBe('estimated');
  });

  it('invokes the authenticated nutrition function and rejects no fields from its status contract', async () => {
    const result = {
      status: 'incomplete' as const,
      totals: null,
      perServing: null,
      unmatched: [0],
    };
    const ingredients = [{ amount: 1, name: 'mystery leaf', unit: 'handful' }];
    supabaseDouble.invoke.mockResolvedValue({ data: result, error: null });

    await expect(calculateRecipeNutrition(ingredients, 2)).resolves.toEqual(result);
    expect(supabaseDouble.invoke).toHaveBeenCalledWith('calculate-nutrition', expect.objectContaining({
      body: { ingredients, servings: 2 },
      signal: expect.any(AbortSignal),
    }));
  });

  it('preserves a structured nutrition rate-limit code', async () => {
    supabaseDouble.invoke.mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), {
        context: new Response(JSON.stringify({ error: { code: 'RATE_LIMITED' } }), { status: 429 }),
      }),
    });

    const error = await calculateRecipeNutrition([{ amount: 1, name: 'egg' }], 1)
      .then(() => null, (caught) => caught);
    expect(userFacingError(error).code).toBe('RATE_LIMITED');
  });
});
