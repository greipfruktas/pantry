# Pantry Recipe MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a polished Expo app for web, iOS, and Android that turns confirmed ingredients into safe, editable recipes with nutrition, history, favorites, sync, and mobile photo recognition.

**Architecture:** One Expo Router client shares TypeScript domain modules across platforms and isolates camera code in native-only files. Supabase provides authentication, PostgreSQL, row-level security, private storage, and Edge Functions. Provider adapters return validated domain objects, so AI and nutrition vendors remain replaceable.

**Tech Stack:** Expo, React Native, Expo Router, TypeScript, TanStack Query, React Hook Form, Zod, Supabase, Deno Edge Functions, Vitest, React Native Testing Library, Maestro, Playwright

## Global Constraints

- Web accepts manual ingredient entry and contains no photo controls or camera permissions.
- iOS and Android accept manual entry and mobile photo recognition.
- Email and password provide MVP authentication; Google and Apple sign-in remain deferred.
- Allergy exclusions are strict and cannot be overridden during generation.
- Optional ingredients remain disabled by default and must carry an `optional` label when enabled.
- Water is the only implicit ingredient; salt, oil, and other staples must appear in the available list.
- Nutrition must carry `estimated`, `confirmed`, or `incomplete` status. Missing source data must never be invented.
- Cooking and saving leave pantry contents unchanged.
- User-owned database rows and images require owner-only access.
- Interactive controls need accessible names, visible focus, sufficient contrast, and 44 by 44 point touch targets.

## File map

- `app/`: route files and layout composition only
- `src/features/auth/`: account forms and session boundary
- `src/features/pantry/`: pantry repository, queries, and screens
- `src/features/cook/`: ingredient selection, request form, and suggestions
- `src/features/recipes/`: recipe detail, editing, history, and favorites
- `src/features/photo/`: native capture and web omission boundary
- `src/domain/`: shared types, schemas, allergen rules, scaling, and nutrition math
- `src/lib/`: Supabase client, query client, errors, and platform-neutral utilities
- `supabase/migrations/`: schema, row-level security, and storage policies
- `supabase/functions/`: provider adapters and authenticated orchestration
- `tests/e2e/`: Playwright web journeys and Maestro mobile journeys

---

### Task 1: Universal application shell

**Files:**
- Create: `package.json`, `app.json`, `tsconfig.json`, `babel.config.js`, `vitest.config.ts`
- Create: `app/_layout.tsx`, `app/routes.ts`, `app/(tabs)/_layout.tsx`, `app/(tabs)/cook.tsx`, `app/(tabs)/recipes.tsx`, `app/(tabs)/pantry.tsx`, `app/(tabs)/profile.tsx`
- Create: `src/lib/query-client.ts`, `src/ui/Screen.tsx`, `src/ui/Text.tsx`, `src/ui/Button.tsx`, `src/theme/tokens.ts`
- Test: `src/ui/Button.test.tsx`, `app/app-routes.test.ts`

**Interfaces:**
- Produces: `AppButtonProps`, `ScreenProps`, shared theme tokens, and tab route names `cook|recipes|pantry|profile`.

- [ ] **Step 1: Scaffold and write failing shell tests**

```ts
// app/app-routes.test.ts
import { describe, expect, it } from 'vitest';
import { tabRoutes } from './routes';
describe('tabRoutes', () => {
  it('keeps Cook first and exposes four destinations', () => {
    expect(tabRoutes.map((route) => route.name)).toEqual(['cook', 'recipes', 'pantry', 'profile']);
  });
});
```

- [ ] **Step 2: Run the test and confirm the missing module failure**

Run: `npm test -- app/app-routes.test.ts`
Expected: FAIL with `Cannot find module './routes'`.

- [ ] **Step 3: Add the smallest route and UI implementation**

```ts
// app/routes.ts
export const tabRoutes = [
  { name: 'cook', title: 'Cook' },
  { name: 'recipes', title: 'Recipes' },
  { name: 'pantry', title: 'Pantry' },
  { name: 'profile', title: 'Profile' },
] as const;
```

Configure Expo Router, strict TypeScript, Vitest, React Native Testing Library, and a warm accessible token set. Render each route through `Screen`; make `AppButton` expose `accessibilityRole="button"`, loading state, focus style, and a 44-point minimum height.

- [ ] **Step 4: Verify all platforms and tests**

Run: `npm test && npx expo export --platform web && npx expo export --platform ios && npx expo export --platform android`
Expected: tests PASS and all three exports complete.

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json app.json tsconfig.json babel.config.js vitest.config.ts app src
git commit -m "feat: establish universal app shell"
```

### Task 2: Domain contracts and safety rules

**Files:**
- Create: `src/domain/ingredients.ts`, `src/domain/recipes.ts`, `src/domain/profile.ts`, `src/domain/generation.ts`, `src/domain/nutrition.ts`, `src/domain/test-fixtures.ts`
- Test: `src/domain/generation.test.ts`, `src/domain/nutrition.test.ts`

**Interfaces:**
- Produces: `IngredientInput`, `GenerationRequest`, `GeneratedRecipe`, `UserRecipe`, `NutritionResult`; `validateRecipeCandidate(candidate, request)`; `scaleRecipe(recipe, servings)`; `calculateNutrition(lines, servings)`; typed `requestFixture(overrides?)` and `recipeFixture(overrides?)` test builders.

- [ ] **Step 1: Write failing rule and calculation tests**

```ts
it('rejects an unlisted staple when optional additions are disabled', () => {
  const request = requestFixture({ available: ['egg'], allowOptional: false });
  expect(() => validateRecipeCandidate(recipeFixture({ ingredients: ['egg', 'oil'] }), request))
    .toThrow('UNAVAILABLE_INGREDIENT:oil');
});

it('blocks allergens even when listed as available', () => {
  const request = requestFixture({ available: ['peanut'], allergens: ['peanut'] });
  expect(() => validateRecipeCandidate(recipeFixture({ ingredients: ['peanut'] }), request))
    .toThrow('ALLERGEN:peanut');
});

it('returns incomplete nutrition without fabricating a value', () => {
  expect(calculateNutrition([{ grams: 100, nutrients: null }], 2)).toEqual({
    status: 'incomplete', totals: null, perServing: null, unmatched: [0],
  });
});
```

- [ ] **Step 2: Verify the tests fail for missing exports**

Run: `npm test -- src/domain/generation.test.ts src/domain/nutrition.test.ts`
Expected: FAIL with missing domain modules.

- [ ] **Step 3: Implement Zod schemas and pure functions**

Normalize names with Unicode normalization, trimming, lowercase, and whitespace collapse. Permit implicit water only. Require each non-available ingredient to use `classification: 'optional'` when `allowOptional` is true. Reject candidate names that match a normalized allergen term. Use decimal arithmetic for nutrient totals and scale amounts by `requestedServings / baseServings`.

- [ ] **Step 4: Run domain tests**

Run: `npm test -- src/domain`
Expected: PASS, including zero servings, fractional quantities, missing matches, optional labels, and allergy failures.

- [ ] **Step 5: Commit**

```bash
git add src/domain
git commit -m "feat: define recipe safety and nutrition domain"
```

### Task 3: Supabase schema, authentication, and ownership

**Files:**
- Create: `supabase/config.toml`, `supabase/seed.sql`
- Create: `supabase/migrations/202608070001_core.sql`, `supabase/migrations/202608070002_rls.sql`, `supabase/migrations/202608070003_storage.sql`
- Create: `src/lib/supabase.ts`, `src/features/auth/AuthProvider.tsx`, `src/features/auth/SignInScreen.tsx`, `src/features/auth/SignUpScreen.tsx`
- Modify: `app/_layout.tsx`
- Test: `supabase/tests/rls.test.sql`, `src/features/auth/SignInScreen.test.tsx`

**Interfaces:**
- Produces: `useAuth(): { user, session, loading, signOut }`; typed `supabase`; owner-scoped tables from the design spec.

- [ ] **Step 1: Write failing RLS and sign-in tests**

```sql
begin;
select plan(2);
select tests.create_supabase_user('owner');
select tests.create_supabase_user('other');
select tests.authenticate_as('other');
select is_empty($$ select * from pantry_items where user_id = tests.get_supabase_uid('owner') $$,
  'another user cannot read pantry items');
select throws_ok($$ insert into pantry_items(user_id, name) values (tests.get_supabase_uid('owner'), 'egg') $$,
  '42501', null, 'another user cannot insert pantry items');
select * from finish();
rollback;
```

- [ ] **Step 2: Confirm the schema tests fail**

Run: `npx supabase start && npx supabase test db`
Expected: FAIL because `pantry_items` and policies do not exist.

- [ ] **Step 3: Create schema, policies, storage, and account screens**

Create every entity named in the design data model with UUID keys, `user_id`, timestamps, foreign keys, and update triggers. Enable RLS and add `auth.uid() = user_id` select/insert/update/delete policies. Create private `food-scans` storage policies under `{user_id}/...`. Implement email/password sign-up, sign-in, sign-out, reset-password link, and auth-gated tabs.

- [ ] **Step 4: Verify ownership and authentication**

Run: `npx supabase db reset && npx supabase test db && npm test -- src/features/auth`
Expected: all database and UI tests PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase src/lib/supabase.ts src/features/auth app/_layout.tsx
git commit -m "feat: add authenticated owner-scoped data layer"
```

### Task 4: Pantry management and Cook input

**Files:**
- Create: `src/features/pantry/pantry-repository.ts`, `src/features/pantry/use-pantry.ts`, `src/features/pantry/PantryScreen.tsx`, `src/features/pantry/PantryItemForm.tsx`
- Create: `src/features/cook/CookScreen.tsx`, `src/features/cook/IngredientPicker.tsx`, `src/features/cook/GenerationSettings.tsx`
- Modify: `app/(tabs)/pantry.tsx`, `app/(tabs)/cook.tsx`
- Test: `src/features/pantry/pantry-repository.test.ts`, `src/features/cook/CookScreen.test.tsx`, `tests/e2e/cook-input.spec.ts`

**Interfaces:**
- Consumes: `IngredientInput`, authenticated `supabase`.
- Produces: `pantryRepository.list/create/update/remove`; `CookDraft { ingredients, servings, allowOptional, dietaryOverrideIds }`.

- [ ] **Step 1: Test synced CRUD and Cook defaults**

```ts
it('starts with one serving and optional additions off', async () => {
  render(<CookScreen />);
  expect(screen.getByLabelText('Servings')).toHaveDisplayValue('1');
  expect(screen.getByRole('switch', { name: 'Allow optional ingredients' })).not.toBeChecked();
  expect(screen.queryByText('Take a photo')).toBeNull(); // web test environment
});
```

- [ ] **Step 2: Confirm failing screens**

Run: `npm test -- src/features/pantry src/features/cook/CookScreen.test.tsx`
Expected: FAIL because the repositories and screens do not exist.

- [ ] **Step 3: Implement pantry CRUD and manual input**

Use TanStack Query keys `['pantry', user.id]`, optimistic writes with rollback, and owner-scoped Supabase queries. Support name plus optional quantity and unit. Let Cook add free-text chips or select pantry items without mutating pantry. Show the pantry summary and recent recipe placeholder below the main action.

- [ ] **Step 4: Verify responsive behavior**

Run: `npm test -- src/features/pantry src/features/cook && npx playwright test tests/e2e/cook-input.spec.ts`
Expected: tests PASS at mobile and desktop viewport projects; web contains no photo action.

- [ ] **Step 5: Commit**

```bash
git add src/features/pantry src/features/cook 'app/(tabs)/pantry.tsx' 'app/(tabs)/cook.tsx' tests/e2e/cook-input.spec.ts
git commit -m "feat: add synced pantry and manual cook input"
```

### Task 5: Profile restrictions

**Files:**
- Create: `src/features/profile/profile-repository.ts`, `src/features/profile/ProfileScreen.tsx`, `src/features/profile/RestrictionForm.tsx`
- Modify: `app/(tabs)/profile.tsx`
- Test: `src/features/profile/ProfileScreen.test.tsx`

**Interfaces:**
- Produces: `profileRepository.getRestrictions/saveRestrictions`; strict `allergens` and overridable `dietaryPreferences`.

- [ ] **Step 1: Write the failing restriction behavior test**

```ts
it('does not offer a per-request override for an allergy', async () => {
  render(<ProfileScreen />);
  await userEvent.click(screen.getByLabelText('Peanut allergy'));
  expect(screen.queryByText('Allow for next recipe')).toBeNull();
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npm test -- src/features/profile`
Expected: FAIL because `ProfileScreen` does not exist.

- [ ] **Step 3: Implement restriction persistence and forms**

Store normalized allergy terms separately from dietary preferences. Offer common choices plus a custom allergy term. Display the medical disclaimer and keep allergy controls separate from dietary controls.

- [ ] **Step 4: Run profile and RLS tests**

Run: `npm test -- src/features/profile && npx supabase test db`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/profile 'app/(tabs)/profile.tsx' supabase/tests
git commit -m "feat: add allergy and dietary profiles"
```

### Task 6: Validated recipe generation

**Files:**
- Create: `supabase/functions/_shared/auth.ts`, `supabase/functions/_shared/errors.ts`, `supabase/functions/_shared/providers/recipe.ts`
- Create: `supabase/functions/_shared/providers/recipe-ai.ts`, `supabase/functions/_shared/validate-recipe.ts`
- Create: `supabase/functions/_test/generation-helpers.ts`
- Create: `supabase/functions/generate-recipes/index.ts`
- Create: `src/features/cook/generation-api.ts`, `src/features/cook/SuggestionList.tsx`
- Modify: `src/features/cook/CookScreen.tsx`
- Test: `supabase/functions/generate-recipes/index.test.ts`, `src/features/cook/SuggestionList.test.tsx`

**Interfaces:**
- Consumes: `GenerationRequest`.
- Produces: `RecipeProvider.generate(request): Promise<unknown>`; `POST /generate-recipes -> { requestId, recipes: GeneratedRecipe[] }`; test helpers `invokeGenerate(requestOverrides, provider)` and `generatedRecipeCount()`.

- [ ] **Step 1: Test validation before persistence**

```ts
Deno.test('rejects provider output containing a blocked allergen', async () => {
  const response = await invokeGenerate({ allergens: ['peanut'] }, providerReturning('peanut noodles'));
  assertEquals(response.status, 422);
  assertEquals(await generatedRecipeCount(), 0);
});
```

- [ ] **Step 2: Confirm the Edge Function test fails**

Run: `deno test --allow-env supabase/functions/generate-recipes/index.test.ts`
Expected: FAIL because the function modules do not exist.

- [ ] **Step 3: Implement authenticated orchestration**

Load restrictions from the authenticated user's rows, merge dietary overrides, call the provider for three structured candidates, parse with the shared schema, enforce allergens and ingredient classifications, retry invalid provider output twice, and persist only valid candidates. Return stable error codes `AUTH_REQUIRED`, `INVALID_INPUT`, `UNSAFE_RECIPE`, `PROVIDER_UNAVAILABLE`, and `RATE_LIMITED`.

- [ ] **Step 4: Add suggestions UI and verify**

Render time, difficulty, ingredient coverage, optional additions, and estimated calories. Preserve `CookDraft` after an error and expose retry.

Run: `deno test --allow-env supabase/functions && npm test -- src/features/cook`
Expected: PASS, including the unsafe output and retry-limit cases.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions src/features/cook
git commit -m "feat: generate and validate recipe suggestions"
```

### Task 7: Recipe detail, serving scale, and nutrition

**Files:**
- Create: `supabase/functions/_shared/providers/nutrition.ts`, `supabase/functions/_shared/providers/nutrition-api.ts`
- Create: `supabase/functions/calculate-nutrition/index.ts`
- Create: `src/features/recipes/RecipeDetailScreen.tsx`, `src/features/recipes/NutritionPanel.tsx`, `src/features/recipes/ServingControl.tsx`
- Create: `app/recipe/[id].tsx`
- Test: `supabase/functions/calculate-nutrition/index.test.ts`, `src/features/recipes/RecipeDetailScreen.test.tsx`

**Interfaces:**
- Produces: `NutritionProvider.match(ingredient): Promise<NutritionMatch | null>`; `POST /calculate-nutrition -> NutritionResult`.

- [ ] **Step 1: Test confirmed and incomplete results**

```ts
it('keeps per-serving nutrition stable when servings and every amount scale together', () => {
  const doubled = scaleRecipe(recipeFixture({ servings: 2, calories: 1000 }), 4);
  expect(doubled.nutrition.perServing.calories).toBe(500);
  expect(doubled.ingredients[0].amount).toBe(recipeFixture().ingredients[0].amount * 2);
});
```

- [ ] **Step 2: Confirm failures**

Run: `npm test -- src/features/recipes src/domain/nutrition.test.ts && deno test supabase/functions/calculate-nutrition/index.test.ts`
Expected: FAIL because detail components and function do not exist.

- [ ] **Step 3: Implement detail and calculation**

Render ordered steps, quantities, time, and servings. Mark nutrition `estimated` until each material ingredient has a quantity and provider match. Return `incomplete` with unmatched names when any match fails. Recalculate after quantity edits; debounce client calls and ignore stale responses.

- [ ] **Step 4: Verify math and UI labels**

Run: `npm test -- src/domain src/features/recipes && deno test supabase/functions/calculate-nutrition`
Expected: PASS for estimated, confirmed, incomplete, and serving-scale cases.

- [ ] **Step 5: Commit**

```bash
git add src/domain src/features/recipes app/recipe supabase/functions
git commit -m "feat: add guided recipes and nutrition"
```

### Task 8: Editing, cooked history, and favorites

**Files:**
- Create: `src/features/recipes/recipe-repository.ts`, `src/features/recipes/RecipeEditor.tsx`, `src/features/recipes/RecipeListScreen.tsx`, `src/features/recipes/use-recipes.ts`
- Modify: `app/(tabs)/recipes.tsx`, `app/recipe/[id].tsx`
- Test: `src/features/recipes/recipe-repository.test.ts`, `src/features/recipes/RecipeEditor.test.tsx`, `tests/e2e/saved-recipe.spec.ts`

**Interfaces:**
- Produces: `saveGeneratedRecipe`, `updateUserRecipe(recipe, version)`, `markCooked`, `setFavorite`, `listHistory`, `listFavorites`.

- [ ] **Step 1: Test immutable source and optimistic conflict handling**

```ts
it('creates a personal snapshot without updating the generated recipe', async () => {
  const saved = await repository.saveGeneratedRecipe('generated-1');
  await repository.updateUserRecipe({ ...saved, title: 'My version' }, saved.version);
  expect(await generatedTitle('generated-1')).toBe('Provider title');
  expect((await repository.get(saved.id)).title).toBe('My version');
});
```

- [ ] **Step 2: Confirm repository tests fail**

Run: `npm test -- src/features/recipes/recipe-repository.test.ts src/features/recipes/RecipeEditor.test.tsx`
Expected: FAIL for missing repository and editor.

- [ ] **Step 3: Implement personal snapshots and lists**

Create a user recipe plus ingredient and step snapshots in one database transaction. Use an integer `version`; reject stale updates with `RECIPE_CONFLICT`. Editing title, ingredients, amounts, steps, servings, and notes updates the snapshot. History filters `cooked_at is not null`; favorites use a unique user and recipe pair. Do not mutate pantry rows.

- [ ] **Step 4: Verify the full manual web journey**

Run: `npm test -- src/features/recipes && npx playwright test tests/e2e/saved-recipe.spec.ts`
Expected: PASS from sign-in through generation, editing, marking cooked, favoriting, and reloading synced data.

- [ ] **Step 5: Commit**

```bash
git add src/features/recipes 'app/(tabs)/recipes.tsx' app/recipe tests/e2e/saved-recipe.spec.ts supabase
git commit -m "feat: save edited recipes, history, and favorites"
```

### Task 9: Native photo recognition and confirmation

**Files:**
- Create: `src/features/photo/PhotoInput.native.tsx`, `src/features/photo/PhotoInput.web.tsx`, `src/features/photo/PhotoConfirmationScreen.tsx`, `src/features/photo/photo-api.ts`
- Create: `supabase/functions/_shared/providers/vision.ts`, `supabase/functions/_shared/providers/vision-ai.ts`, `supabase/functions/recognize-ingredients/index.ts`
- Modify: `src/features/cook/CookScreen.tsx`, `app.json`
- Test: `src/features/photo/PhotoInput.test.tsx`, `supabase/functions/recognize-ingredients/index.test.ts`, `tests/e2e/mobile-photo.yaml`

**Interfaces:**
- Produces: `PhotoInputProps { onConfirmed(items: IngredientInput[]): void }`; `POST /recognize-ingredients -> { scanId, candidates: { name, confidence }[] }`.

- [ ] **Step 1: Test platform separation and confirmation**

```ts
it('requires confirmation before adding recognized items', async () => {
  render(<PhotoConfirmationScreen candidates={[{ name: 'tomato', confidence: 0.82 }]} onConfirm={confirm} />);
  expect(confirm).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Use 1 ingredient' }));
  expect(confirm).toHaveBeenCalledWith([{ name: 'tomato' }]);
});
```

- [ ] **Step 2: Confirm missing-module failures**

Run: `npm test -- src/features/photo && deno test supabase/functions/recognize-ingredients/index.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement native capture, private upload, and recognition**

Request permission after the user taps `Take a photo`. Resize and compress before upload, validate MIME type and size server-side, store under the authenticated user's folder, and return editable candidates. Provide rename, remove, and add controls. The `.web.tsx` module returns `null` and imports no camera package.

- [ ] **Step 4: Verify native flow and web omission**

Run: `npm test -- src/features/photo && deno test supabase/functions/recognize-ingredients && npx expo export --platform web && maestro test tests/e2e/mobile-photo.yaml`
Expected: tests PASS; web export contains no photo control; mobile journey confirms items before generation.

- [ ] **Step 5: Commit**

```bash
git add src/features/photo src/features/cook app.json supabase/functions tests/e2e/mobile-photo.yaml
git commit -m "feat: add confirmed mobile ingredient recognition"
```

### Task 10: Resilience, privacy, and release verification

**Files:**
- Create: `src/lib/persisted-drafts.ts`, `src/lib/error-copy.ts`, `src/ui/ErrorState.tsx`, `src/ui/OfflineBanner.tsx`
- Create: `supabase/functions/delete-expired-scans/index.ts`, `docs/privacy.md`, `docs/release-checklist.md`
- Create: `tests/e2e/manual-mobile.yaml`, `tests/e2e/cross-device.spec.ts`, `tests/e2e/accessibility.spec.ts`
- Modify: all feature screens that submit data
- Test: `src/lib/persisted-drafts.test.ts`, `supabase/functions/delete-expired-scans/index.test.ts`

**Interfaces:**
- Produces: `saveDraft/loadDraft/clearDraft`; stable user-facing copy for server error codes; scan-retention cleanup.

- [ ] **Step 1: Write failure-recovery and retention tests**

```ts
it('restores a generation draft after a failed request', async () => {
  await saveDraft('cook', { ingredients: [{ name: 'egg' }], servings: 2, allowOptional: false });
  expect(await loadDraft('cook')).toMatchObject({ servings: 2, allowOptional: false });
});
```

Test the cleanup function with one expired scan and one current scan; assert that it removes only the expired database record and storage object.

- [ ] **Step 2: Confirm failures**

Run: `npm test -- src/lib/persisted-drafts.test.ts && deno test supabase/functions/delete-expired-scans/index.test.ts`
Expected: FAIL because persistence and cleanup do not exist.

- [ ] **Step 3: Implement recovery, cleanup, privacy controls, and accessibility fixes**

Persist unsent form drafts per authenticated user. Clear them after a successful save. Map server codes to actionable copy and keep retry inputs. Add account-data deletion, scan deletion, retention documentation, permission explanations, loading states, keyboard order, focus restoration, and screen-reader announcements.

- [ ] **Step 4: Run the complete release gate**

Run: `npm test && npx supabase db reset && npx supabase test db && deno test --allow-env supabase/functions && npx playwright test && maestro test tests/e2e/manual-mobile.yaml tests/e2e/mobile-photo.yaml && npx expo export --platform web && npx expo export --platform ios && npx expo export --platform android`
Expected: every command exits 0. Manual QA from `docs/release-checklist.md` confirms sign-up, password reset, web manual flow, mobile photo flow, allergy blocking, nutrition labels, recipe edits, conflict copy, cross-device history, favorites, deletion, focus, and screen-reader names.

- [ ] **Step 5: Commit**

```bash
git add src supabase/functions docs tests
git commit -m "feat: harden pantry recipe MVP for release"
```

## Completion criteria

- All ten task commits exist in order and contain no unrelated changes.
- The release gate in Task 10 passes from a clean checkout.
- A reviewer verifies every success criterion from the design spec against a named automated or manual check.
- The team records provider credentials and Supabase project values in deployment secrets, never tracked files.
- Web, iOS, and Android release builds use the same backend schema and typed contracts.
