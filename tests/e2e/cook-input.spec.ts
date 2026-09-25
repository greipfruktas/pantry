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

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript((storedSession) => {
    window.localStorage.setItem('sb-127-auth-token', JSON.stringify(storedSession));
  }, session);
  await page.route('**/rest/v1/pantry_items**', async (route) => {
    expect(route.request().method()).toBe('GET');
    const url = new URL(route.request().url());
    expect(url.searchParams.get('user_id')).toBe(`eq.${session.user.id}`);
    await route.fulfill({
      contentType: 'application/json',
      headers: { 'content-range': '0-0/*' },
      json: [{
        id: 'pantry-tomato',
        user_id: session.user.id,
        name: 'Tomato',
        normalized_name: 'tomato',
        user_label: null,
        quantity: 2,
        unit: null,
        created_at: '2026-08-07T08:00:00.000Z',
        updated_at: '2026-08-07T08:00:00.000Z',
      }],
      status: 200,
    });
  });
  await page.goto('/cook');
});

test('accepts manual and pantry ingredients without a web photo action', async ({ page }) => {
  await expect(page.getByLabel('Servings')).toHaveValue('1');
  await expect(page.getByRole('switch', { name: 'Allow optional ingredients' })).not.toBeChecked();
  await expect(page.getByText('Take a photo')).toHaveCount(0);

  await page.getByLabel('Add ingredient').fill('Basil');
  await page.getByRole('button', { name: 'Add Basil' }).click();
  await page.getByRole('button', { name: 'Use Tomato from pantry' }).click();

  await expect(page.getByRole('button', { name: 'Remove Basil' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Tomato' })).toBeVisible();
  await expect(page.getByText('1 item ready to use')).toBeVisible();
  await expect(page.getByText('No cooked recipes yet.')).toBeVisible();
});

test('keeps the primary input within the viewport', async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'Find recipes' })).toBeVisible();
});

test('durably saves an edit before an immediate hard reload', async ({ page }) => {
  await page.getByLabel('Add ingredient').fill('Egg');
  await page.getByRole('button', { name: 'Add Egg' }).click();
  await page.reload();

  await expect(page.getByRole('button', { name: 'Remove Egg' })).toBeVisible();
});

test('does not restore owner A draft after switching the persisted session to owner B', async ({ page }) => {
  await page.getByLabel('Add ingredient').fill('Secret saffron');
  await page.getByRole('button', { name: 'Add Secret saffron' }).click();
  await page.route('**/rest/v1/allergy_exclusions**', (route) => route.fulfill({ json: [], status: 200 }));
  await page.route('**/rest/v1/dietary_preferences**', (route) => route.fulfill({ json: [], status: 200 }));
  await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204 }));
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('Welcome back')).toBeVisible();
  await page.waitForFunction(() => window.localStorage.getItem('sb-127-auth-token') === null);
  const ownerBSession = { ...session, access_token: 'owner-b-token', refresh_token: 'owner-b-refresh', user: {
    ...session.user, email: 'owner-b@example.com', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  } };
  await page.route('**/auth/v1/token?grant_type=password', (route) => route.fulfill({ json: ownerBSession, status: 200 }));
  await page.unroute('**/rest/v1/pantry_items**');
  await page.route('**/rest/v1/pantry_items**', (route) => route.fulfill({
    contentType: 'application/json', headers: { 'content-range': '*/0' }, json: [], status: 200,
  }));
  await page.getByLabel('Email').fill('owner-b@example.com');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('password-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'What can we cook?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Secret saffron' })).toHaveCount(0);
});
