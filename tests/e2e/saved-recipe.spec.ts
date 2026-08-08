import { expect, test } from '@playwright/test';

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
const savedId = '22222222-2222-4222-8222-222222222222';

test('saves, edits, cooks, favorites, and reloads a personal snapshot', async ({ context, page }) => {
  await context.addInitScript((storedSession) => {
    window.localStorage.setItem('sb-127-auth-token', JSON.stringify(storedSession));
  }, session);

  const generated = {
    id: generatedId,
    title: 'Provider tomato plate',
    servings: 2,
    ingredients: [{ amount: 2, name: 'tomato', unit: 'each' }],
    steps: ['Slice the tomato.', 'Serve.'],
    nutrition: {
      status: 'estimated' as const,
      totals: { calories: 50, protein: 2, carbohydrates: 10, fat: 0 },
      perServing: { calories: 25, protein: 1, carbohydrates: 5, fat: 0 },
      unmatched: [],
    },
  };
  let personal = {
    ...generated,
    id: savedId,
    cookedAt: null as string | null,
    isFavorite: false,
    notes: null as string | null,
    sourceGeneratedRecipeId: generatedId,
    version: 0,
  };
  let generatedSourceWrites = 0;

  await page.route('**/rest/v1/generated_recipes**', async (route) => {
    if (route.request().method() !== 'GET') generatedSourceWrites += 1;
    await route.fulfill({
      contentType: 'application/json',
      json: { id: generatedId, recipe: { ...generated, id: 'provider-id' } },
      status: 200,
    });
  });

  await page.route('**/rest/v1/rpc/**', async (route) => {
    const rpc = new URL(route.request().url()).pathname.split('/').pop();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (rpc === 'save_generated_recipe') {
      expect(body.generated_recipe_id).toBe(generatedId);
    } else if (rpc === 'update_user_recipe') {
      expect(body.expected_version).toBe(personal.version);
      const edit = body.recipe as typeof generated & { notes: string | null };
      personal = { ...personal, ...edit, version: personal.version + 1 };
    } else if (rpc === 'mark_recipe_cooked') {
      personal = { ...personal, cookedAt: '2026-08-08T09:00:00.000Z' };
    } else if (rpc === 'set_recipe_favorite') {
      personal = { ...personal, isFavorite: body.favorite === true };
    }

    const data = rpc === 'list_recipe_history'
      ? (personal.cookedAt ? [personal] : [])
      : rpc === 'list_favorite_recipes'
        ? (personal.isFavorite ? [personal] : [])
        : personal;
    await route.fulfill({ contentType: 'application/json', json: data, status: 200 });
  });

  await page.goto(`/recipe/${generatedId}`);
  await expect(page.getByText('Provider tomato plate')).toBeVisible();
  await page.getByRole('button', { name: 'Save recipe' }).click();

  await expect(page.getByRole('heading', { name: 'Edit recipe' })).toBeVisible();
  await page.getByLabel('Recipe title').fill('My tomato plate');
  await page.getByLabel('Ingredient 1 amount').fill('3.5');
  await page.getByRole('textbox', { name: 'Step 1', exact: true }).fill('Slice and season.');
  await page.getByLabel('Recipe notes').fill('Use the red bowl.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();

  await page.getByRole('button', { name: 'Mark cooked' }).click();
  await expect(page.getByText('Cooked today')).toBeVisible();
  await page.getByRole('button', { name: 'Add to favorites' }).click();
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Recipe title')).toHaveValue('My tomato plate');
  await expect(page.getByLabel('Recipe notes')).toHaveValue('Use the red bowl.');
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible();

  await page.goto('/recipes');
  await expect(page.getByRole('heading', { name: 'Favorites' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cooking history' })).toBeVisible();
  await expect(page.getByText('My tomato plate').first()).toBeVisible();
  expect(generatedSourceWrites).toBe(0);
});
