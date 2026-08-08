import assert from 'node:assert/strict';

import { recipeFixture } from '../../../src/domain/test-fixtures.ts';
import { RecipeProviderError } from '../_shared/providers/recipe.ts';
import {
  generatedRecipeCount,
  generationRequestCount,
  invokeGenerate,
  persistedGeneration,
  providerReturning,
  providerReturningOutput,
  recordingProvider,
} from '../_test/generation-helpers.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

async function errorCode(response: Response) {
  const body = await response.json() as { error?: { code?: string } };
  return body.error?.code;
}

testCase('rejects provider output containing a blocked stored allergen before persistence', async () => {
  const response = await invokeGenerate(
    { allergens: ['peanut'] },
    providerReturning('peanut noodles'),
  );

  assert.equal(response.status, 422);
  assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  assert.equal(await generatedRecipeCount(), 0);
});

testCase('client allergy data cannot remove a stored strict exclusion', async () => {
  const response = await invokeGenerate(
    { available: ['peanut'] },
    providerReturning('peanut noodles'),
    { clientAllergens: [], storedAllergens: ['peanut'] },
  );

  assert.equal(response.status, 422);
  assert.equal(await generatedRecipeCount(), 0);
});

testCase('retries invalid provider output twice and never persists a partial batch', async () => {
  let calls = 0;
  const provider = {
    async generate() {
      calls += 1;
      return {
        recipes: [
          recipeFixture({ id: `valid-${calls}-1` }),
          recipeFixture({ id: `valid-${calls}-2` }),
          { title: 'Malformed provider output' },
        ],
      };
    },
  };

  const response = await invokeGenerate({}, provider);

  assert.equal(response.status, 422);
  assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  assert.equal(calls, 3);
  assert.equal(await generationRequestCount(), 1);
  assert.equal(await generatedRecipeCount(), 0);
});

testCase('persists and returns exactly three candidates only after validation', async () => {
  const response = await invokeGenerate({}, providerReturning('egg bowls'));
  const body = await response.json() as { requestId: string; recipes: unknown[] };

  assert.equal(response.status, 200);
  assert.equal(body.requestId, 'request-1');
  assert.equal(body.recipes.length, 3);
  assert.equal(await generatedRecipeCount(), 3);
});

testCase('applies stored dietary preferences except explicit per-request overrides', async () => {
  const recipes = {
    recipes: [
      recipeFixture({ id: 'recipe-1' }),
      recipeFixture({ id: 'recipe-2' }),
      recipeFixture({ id: 'recipe-3' }),
    ],
  };
  const { provider, requests } = recordingProvider(recipes);
  const response = await invokeGenerate(
    { dietaryOverrideIds: ['vegetarian'] },
    provider,
    { dietaryPreferences: ['vegan', 'vegetarian'] },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(requests[0]?.dietaryPreferenceIds, ['vegan']);
  assert.deepEqual(persistedGeneration()?.request.dietaryOverrideIds, ['vegetarian']);
});

testCase('requires authentication before invoking a paid provider', async () => {
  let called = false;
  const response = await invokeGenerate({}, {
    async generate() {
      called = true;
      return providerReturningOutput({}).generate({} as never);
    },
  }, { authenticated: false });

  assert.equal(response.status, 401);
  assert.equal(await errorCode(response), 'AUTH_REQUIRED');
  assert.equal(called, false);
});

testCase('rejects invalid input before invoking a paid provider', async () => {
  let called = false;
  const response = await invokeGenerate({ available: [] }, {
    async generate() {
      called = true;
      return {};
    },
  });

  assert.equal(response.status, 400);
  assert.equal(await errorCode(response), 'INVALID_INPUT');
  assert.equal(called, false);
});

testCase('returns a stable local rate-limit error before invoking a paid provider', async () => {
  let called = false;
  const response = await invokeGenerate({}, {
    async generate() {
      called = true;
      return {};
    },
  }, { rateLimited: true });

  assert.equal(response.status, 429);
  assert.equal(await errorCode(response), 'RATE_LIMITED');
  assert.equal(called, false);
});

testCase('maps provider failures to stable errors without exposing provider details', async () => {
  const response = await invokeGenerate({}, {
    async generate() {
      throw new Error('secret upstream diagnostic');
    },
  });
  const body = await response.json() as { error: { code: string; message: string } };

  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'PROVIDER_UNAVAILABLE');
  assert.equal(body.error.message.includes('secret upstream diagnostic'), false);
});

testCase('maps provider throttling to the stable rate-limit error', async () => {
  const response = await invokeGenerate({}, {
    async generate() {
      throw new RecipeProviderError('RATE_LIMITED');
    },
  });

  assert.equal(response.status, 429);
  assert.equal(await errorCode(response), 'RATE_LIMITED');
});
