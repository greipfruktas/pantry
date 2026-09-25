import { expect, test } from '@playwright/test';

import type { GeneratedRecipe, UserRecipe } from '../../src/domain/recipes';

const session = {
  access_token: 'playwright-access-token',
  expires_at: 2_000_000_000,
  expires_in: 3600,
  refresh_token: 'playwright-refresh-token',
  token_type: 'bearer',
  user: {
    id: '43aa10f9-579b-48fb-8474-10e245b14d30',
    app_metadata: { provider: 'email', providers: ['email'] },
    aud: 'authenticated',
    created_at: '2026-08-07T08:00:00.000Z',
    email: 'cook@example.com',
    identities: [],
    is_anonymous: false,
    phone: '',
    role: 'authenticated',
    updated_at: '2026-08-07T08:00:00.000Z',
    user_metadata: {},
  },
};

const generatedId = '11111111-1111-4111-8111-111111111111';
const generatedIds = [
  generatedId,
  '11111111-1111-4111-8111-111111111112',
  '11111111-1111-4111-8111-111111111113',
];
const savedId = '22222222-2222-4222-8222-222222222222';

test('signs in, generates, saves, edits, recalculates, cooks, favorites, and reloads synced data', async ({ page }) => {
  const events: string[] = [];
  let generatedSourceWrites = 0;
  let pantryWrites = 0;
  const generated: GeneratedRecipe = {
    excludedAllergens: [],
    id: generatedId,
    title: 'Provider tomato plate',
    servings: 1,
    ingredients: [{ amount: 2, name: 'tomato', unit: 'each' }],
    steps: ['Slice the tomato.', 'Serve.'],
    nutrition: {
      status: 'estimated' as const,
      totals: { calories: 50, protein: 2, carbohydrates: 10, fat: 0 },
      perServing: { calories: 50, protein: 2, carbohydrates: 10, fat: 0 },
      unmatched: [],
    },
  };
  let personal: UserRecipe = {
    ...generated,
    id: savedId,
    cookedAt: null as string | null,
    isFavorite: false,
    notes: null as string | null,
    sourceGeneratedRecipeId: generatedId,
    version: 0,
  };

  await page.route('**/auth/v1/token?grant_type=password', async (route) => {
    events.push('auth:password');
    expect(route.request().postDataJSON()).toEqual({
      email: 'cook@example.com',
      password: 'correct horse battery staple',
      gotrue_meta_security: {},
    });
    await route.fulfill({ contentType: 'application/json', json: session, status: 200 });
  });

  await page.route('**/rest/v1/pantry_items**', async (route) => {
    if (route.request().method() !== 'GET') {
      pantryWrites += 1;
      await route.fulfill({ contentType: 'application/json', json: { error: 'unexpected pantry write' }, status: 500 });
      return;
    }
    const url = new URL(route.request().url());
    expect(url.searchParams.get('user_id')).toBe(`eq.${session.user.id}`);
    events.push('pantry:get');
    await route.fulfill({
      contentType: 'application/json',
      headers: { 'content-range': '*/0' },
      json: [],
      status: 200,
    });
  });

  await page.route('**/functions/v1/**', async (route) => {
    const functionName = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    expect(route.request().headers().authorization).toContain(session.access_token);

    if (functionName === 'generate-recipes') {
      events.push('generation:request');
      expect(body).toEqual({
        allergens: [],
        allowOptional: false,
        available: ['Tomato'],
        dietaryOverrideIds: [],
        requestedServings: 1,
      });
      await route.fulfill({
        contentType: 'application/json',
        json: {
          recipes: generatedIds.map((id, index) => ({
            ...generated,
            id,
            title: index === 0 ? generated.title : `Alternative tomato plate ${index}`,
          })),
          requestId: 'generation-request-1',
        },
        status: 200,
      });
      return;
    }

    if (functionName === 'calculate-nutrition') {
      events.push('nutrition:request');
      expect(body).toEqual({ recipeId: savedId, version: 1 });
      expect(personal.nutrition.status).toBe('incomplete');
      const nutrition: UserRecipe['nutrition'] = {
        status: 'confirmed' as const,
        totals: { calories: 75, protein: 3, carbohydrates: 15, fat: 0 },
        perServing: { calories: 75, protein: 3, carbohydrates: 15, fat: 0 },
        unmatched: [],
      };
      personal = { ...personal, nutrition };
      events.push('nutrition:persist');
      await route.fulfill({ contentType: 'application/json', json: nutrition, status: 200 });
      return;
    }

    events.push(`unexpected:function:${functionName}`);
    await route.fulfill({ contentType: 'application/json', json: { error: 'unexpected function' }, status: 500 });
  });

  await page.route('**/rest/v1/generated_recipes**', async (route) => {
    if (route.request().method() !== 'GET') {
      generatedSourceWrites += 1;
      await route.fulfill({ contentType: 'application/json', json: { error: 'unexpected source write' }, status: 500 });
      return;
    }
    events.push('generated:get');
    await route.fulfill({
      contentType: 'application/json',
      json: { id: generatedId, recipe: { ...generated, id: 'provider-controlled-id' } },
      status: 200,
    });
  });

  await page.route('**/rest/v1/rpc/**', async (route) => {
    const rpc = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() as Record<string, unknown>;

    if (rpc === 'save_generated_recipe_snapshot') {
      events.push('rpc:save');
      expect(body.generated_recipe_id).toBe(generatedId);
      expect(body.edited_recipe).toMatchObject({ title: generated.title });
    } else if (rpc === 'update_user_recipe') {
      events.push('rpc:update');
      expect(body.expected_version).toBe(personal.version);
      const edit = body.recipe as typeof generated & { notes: string | null };
      expect(edit).not.toHaveProperty('nutrition');
      personal = {
        ...personal,
        ...edit,
        nutrition: {
          status: 'incomplete',
          totals: null,
          perServing: null,
          unmatched: [0],
        },
        version: personal.version + 1,
      };
    } else if (rpc === 'get_user_recipe') {
      events.push('rpc:get');
      expect(body.recipe_id).toBe(savedId);
    } else if (rpc === 'mark_recipe_cooked') {
      events.push('rpc:cooked');
      personal = { ...personal, cookedAt: '2026-08-08T09:00:00.000Z' };
    } else if (rpc === 'set_recipe_favorite') {
      events.push('rpc:favorite');
      personal = { ...personal, isFavorite: body.favorite === true };
    } else if (rpc === 'list_recipe_history') {
      events.push('rpc:history');
    } else if (rpc === 'list_favorite_recipes') {
      events.push('rpc:favorites');
    } else {
      events.push(`unexpected:rpc:${rpc}`);
      await route.fulfill({ contentType: 'application/json', json: { error: 'unexpected rpc' }, status: 500 });
      return;
    }

    const data = rpc === 'list_recipe_history'
      ? (personal.cookedAt ? [personal] : [])
      : rpc === 'list_favorite_recipes'
        ? (personal.isFavorite ? [personal] : [])
        : personal;
    await route.fulfill({ contentType: 'application/json', json: data, status: 200 });
  });

  await page.goto('/cook');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByLabel('Email').fill('cook@example.com');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByText('What can we cook?', { exact: true })).toBeVisible();
  await page.getByLabel('Add ingredient').fill('Tomato');
  await page.getByRole('button', { name: 'Add Tomato' }).click();
  await page.getByRole('button', { name: 'Find recipes' }).click();

  await expect(page.getByLabel('Recipe suggestions')).toBeVisible();
  await page.getByRole('button', { name: 'Open Provider tomato plate' }).click();
  await expect(page.getByText('Provider tomato plate')).toBeVisible();
  await page.getByRole('button', { name: 'Save recipe' }).click();

  await expect(page.getByText('Edit recipe', { exact: true })).toBeVisible();
  await page.getByLabel('Recipe title').fill('My tomato plate');
  await page.getByLabel('Ingredient 1 amount').fill('3.5');
  await page.getByRole('textbox', { name: 'Step 1', exact: true }).fill('Slice and season.');
  await page.getByLabel('Recipe notes').fill('Use the red bowl.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved. Nutrition updated.')).toBeVisible();
  await expect(page.getByText('Based on confirmed quantities')).toBeVisible();

  await page.getByRole('button', { name: 'Mark cooked' }).click();
  await expect(page.getByText('Cooked today')).toBeVisible();
  await page.getByRole('button', { name: 'Add to favorites' }).click();
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Recipe title')).toHaveValue('My tomato plate');
  await expect(page.getByLabel('Recipe notes')).toHaveValue('Use the red bowl.');
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();
  await expect(page.getByText('Based on confirmed quantities')).toBeVisible();

  await page.goto('/recipes');
  await expect(page.getByText('Favorites', { exact: true })).toBeVisible();
  await expect(page.getByText('Cooking history', { exact: true })).toBeVisible();
  await expect(page.getByText('My tomato plate').first()).toBeVisible();

  expect(events.slice(0, 10)).toEqual([
    'auth:password',
    'pantry:get',
    'generation:request',
    'generated:get',
    'rpc:save',
    'rpc:update',
    'nutrition:request',
    'nutrition:persist',
    'rpc:get',
    'rpc:cooked',
  ]);
  expect(events.indexOf('rpc:favorite')).toBeGreaterThan(events.indexOf('rpc:cooked'));
  expect(events.lastIndexOf('rpc:get')).toBeGreaterThan(events.indexOf('rpc:favorite'));
  expect(events).toContain('rpc:history');
  expect(events).toContain('rpc:favorites');
  expect(events.filter((event) => event.startsWith('unexpected:'))).toEqual([]);
  expect(generatedSourceWrites).toBe(0);
  expect(pantryWrites).toBe(0);
});
