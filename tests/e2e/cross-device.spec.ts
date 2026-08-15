import { expect, test, type BrowserContext, type Route } from '@playwright/test';

import type { UserRecipe } from '../../src/domain/recipes';

const session = {
  access_token: 'cross-device-access-token',
  expires_at: 2_000_000_000,
  expires_in: 3600,
  refresh_token: 'cross-device-refresh-token',
  token_type: 'bearer',
  user: {
    id: '43aa10f9-579b-48fb-8474-10e245b14d30',
    app_metadata: { provider: 'email', providers: ['email'] },
    aud: 'authenticated',
    created_at: '2026-08-07T08:00:00.000Z',
    email: 'sync@example.com',
    identities: [],
    is_anonymous: false,
    phone: '',
    role: 'authenticated',
    updated_at: '2026-08-07T08:00:00.000Z',
    user_metadata: {},
  },
};

const recipeId = '22222222-2222-4222-8222-222222222222';

async function installSession(context: BrowserContext) {
  await context.addInitScript((storedSession) => {
    window.localStorage.setItem('sb-127-auth-token', JSON.stringify(storedSession));
  }, session);
}

test('syncs cooking history and favorites between two authenticated devices', async ({ baseURL, browser }) => {
  let isFavorite = false;
  let cookedAt: string | null = null;
  const baseRecipe: UserRecipe = {
    cookedAt: null,
    excludedAllergens: [],
    id: recipeId,
    ingredients: [{ amount: 2, name: 'tomato', unit: 'each' }],
    isFavorite: false,
    notes: null,
    nutrition: {
      perServing: { calories: 50, carbohydrates: 10, fat: 0, protein: 2 },
      status: 'estimated',
      totals: { calories: 100, carbohydrates: 20, fat: 0, protein: 4 },
      unmatched: [],
    },
    servings: 2,
    sourceGeneratedRecipeId: null,
    steps: ['Slice the tomatoes.', 'Serve.'],
    title: 'Shared tomato plate',
    version: 0,
  };
  const currentRecipe = () => ({ ...baseRecipe, cookedAt, isFavorite });

  async function handleRpc(route: Route) {
    expect(route.request().headers().authorization).toContain(session.access_token);
    const rpc = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (rpc === 'set_recipe_favorite') {
      expect(body.recipe_id).toBe(recipeId);
      isFavorite = body.favorite === true;
    } else if (rpc === 'mark_recipe_cooked') {
      expect(body.recipe_id).toBe(recipeId);
      cookedAt = '2026-08-08T09:00:00.000Z';
    } else if (rpc === 'get_user_recipe') {
      expect(body.recipe_id).toBe(recipeId);
    } else if (rpc !== 'list_recipe_history' && rpc !== 'list_favorite_recipes') {
      await route.fulfill({ contentType: 'application/json', json: { error: 'unexpected rpc' }, status: 500 });
      return;
    }
    const data = rpc === 'list_recipe_history'
      ? (cookedAt ? [currentRecipe()] : [])
      : rpc === 'list_favorite_recipes'
        ? (isFavorite ? [currentRecipe()] : [])
        : currentRecipe();
    await route.fulfill({ contentType: 'application/json', json: data, status: 200 });
  }

  const firstContext = await browser.newContext({ baseURL });
  const secondContext = await browser.newContext({ baseURL });
  await Promise.all([installSession(firstContext), installSession(secondContext)]);
  await Promise.all([
    firstContext.route('**/rest/v1/rpc/**', handleRpc),
    secondContext.route('**/rest/v1/rpc/**', handleRpc),
  ]);
  const firstDevice = await firstContext.newPage();
  const secondDevice = await secondContext.newPage();

  try {
    await Promise.all([firstDevice.goto('/recipes'), secondDevice.goto('/recipes')]);
    await expect(firstDevice.getByRole('heading', { name: 'Cooking history' })).toBeVisible();
    await expect(secondDevice.getByText('No favorites yet.')).toBeVisible();
    await expect(secondDevice.getByText('No cooked recipes yet.')).toBeVisible();

    await firstDevice.goto(`/recipe/${recipeId}?saved=1`);
    await firstDevice.getByRole('button', { name: 'Mark cooked' }).click();
    await expect(firstDevice.getByText('Cooked today')).toBeVisible();
    await firstDevice.getByRole('button', { name: 'Add to favorites' }).click();
    await expect(firstDevice.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();

    await secondDevice.reload();
    const history = secondDevice.getByRole('region', { name: 'Cooking history' });
    await expect(history.getByRole('heading', { name: 'Cooking history' })).toBeVisible();
    await expect(secondDevice.getByRole('heading', { name: 'Favorites' })).toBeVisible();
    await expect(history.getByRole('button', { name: 'Open Shared tomato plate' })).toBeVisible();
    await history.getByRole('button', { name: 'Open Shared tomato plate' }).click();
    await secondDevice.getByRole('button', { name: 'Remove from favorites' }).click();
    await expect(secondDevice.getByRole('button', { name: 'Add to favorites' })).toBeVisible();

    await firstDevice.goto('/recipes');
    await expect(firstDevice.getByText('No favorites yet.')).toBeVisible();
    await expect(firstDevice.getByRole('button', { name: 'Open Shared tomato plate' })).toBeVisible();
  } finally {
    await Promise.all([firstContext.close(), secondContext.close()]);
  }
});
