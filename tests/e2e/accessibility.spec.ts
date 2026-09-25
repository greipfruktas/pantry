import { expect, test } from '@playwright/test';

const session = {
  access_token: 'accessibility-access-token',
  expires_at: 2_000_000_000,
  expires_in: 3600,
  refresh_token: 'accessibility-refresh-token',
  token_type: 'bearer',
  user: {
    id: '43aa10f9-579b-48fb-8474-10e245b14d30',
    app_metadata: { provider: 'email', providers: ['email'] },
    aud: 'authenticated',
    created_at: '2026-08-07T08:00:00.000Z',
    email: 'accessibility@example.com',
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
      headers: { 'content-range': '*/0' },
      json: [],
      status: 200,
    });
  });
  await page.route('**/functions/v1/generate-recipes', async (route) => {
    expect(route.request().headers().authorization).toContain(session.access_token);
    await route.fulfill({
      contentType: 'application/json',
      json: { error: { code: 'RATE_LIMITED' } },
      status: 429,
    });
  });
  await page.route('**/rest/v1/allergy_exclusions**', (route) => route.fulfill({
    contentType: 'application/json', json: [], status: 200,
  }));
  await page.route('**/rest/v1/dietary_preferences**', (route) => route.fulfill({
    contentType: 'application/json', json: [], status: 200,
  }));
  await page.goto('/cook');
});

test('uses one DOM-focusable control per profile restriction switch', async ({ page }) => {
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Peanut' })).toBeVisible();
  await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Peanut' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('switch', { name: 'Tree nut' })).toBeFocused();
});

test('exposes screen-reader names, logical keyboard order, focused errors, and offline status', async ({ context, page }) => {
  await expect(page.getByRole('heading', { name: 'What can we cook?' })).toBeVisible();
  const ingredient = page.getByRole('textbox', { name: 'Add ingredient' });
  await expect(ingredient).toBeVisible();
  await expect(page.getByLabel('Servings')).toHaveValue('1');
  await expect(page.getByRole('switch', { name: 'Allow optional ingredients' })).not.toBeChecked();
  await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
  await page.getByLabel('Servings').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('switch', { name: 'Allow optional ingredients' })).toBeFocused();

  await ingredient.fill('Egg');
  await ingredient.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Add Egg' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove Egg' })).toBeVisible();

  await page.getByRole('button', { name: 'Find recipes' }).click();
  const error = page.getByRole('alert').filter({ hasText: 'Too many requests' });
  await expect(error).toContainText('Your changes are still here.');
  await expect(error).toBeFocused();
  await expect(page.getByRole('button', { name: 'Remove Egg' })).toBeVisible();

  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByText('You’re offline. Your unsent changes stay on this device.')).toBeVisible();
});
