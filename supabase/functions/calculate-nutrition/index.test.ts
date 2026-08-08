import assert from 'node:assert/strict';

import type { IngredientInput } from '../../../src/domain/ingredients.ts';
import type { NutritionProvider } from '../_shared/providers/nutrition.ts';
import { NutritionApiProvider } from '../_shared/providers/nutrition-api.ts';
import { createCalculateNutritionHandler } from './index.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

function request(body: unknown, authorization = 'Bearer test-token'): Request {
  return new Request('http://localhost/calculate-nutrition', {
    body: JSON.stringify(body),
    headers: { authorization, 'content-type': 'application/json' },
    method: 'POST',
  });
}

function providerMatching(
  match: NutritionProvider['match'],
): NutritionProvider {
  return { match };
}

function handlerWith(provider: NutritionProvider) {
  return createCalculateNutritionHandler({
    authenticate: async () => ({ client: {}, userId: 'user-1' }),
    provider,
  });
}

testCase('calculates confirmed totals only from provider matches for quantified ingredients', async () => {
  const matchedNames: string[] = [];
  const provider = providerMatching(async (ingredient) => {
    matchedNames.push(ingredient.name);
    if (ingredient.name === 'egg') {
      return {
        grams: 100,
        nutrients: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
        sourceId: 'food-egg',
        sourceName: 'Whole egg',
      };
    }
    return {
      grams: 10,
      nutrients: { calories: 884, protein: 0, carbohydrates: 0, fat: 99.5 },
      sourceId: 'food-oil',
      sourceName: 'Olive oil',
    };
  });

  const response = await handlerWith(provider)(request({
    ingredients: [
      { amount: 2, name: 'egg', unit: 'each' },
      { amount: 10, name: 'olive oil', unit: 'g' },
    ],
    servings: 2,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'confirmed',
    totals: { calories: 243.4, protein: 13, carbohydrates: 1.1, fat: 20.95 },
    perServing: { calories: 121.7, protein: 6.5, carbohydrates: 0.55, fat: 10.475 },
    unmatched: [],
  });
  assert.deepEqual(matchedNames, ['egg', 'olive oil']);
});

testCase('returns incomplete provenance and no nutrient values when any provider match is missing', async () => {
  const response = await handlerWith(providerMatching(async (ingredient) => (
    ingredient.name === 'egg'
      ? {
        grams: 100,
        nutrients: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
        sourceId: 'food-egg',
        sourceName: 'Whole egg',
      }
      : null
  )))(request({
    ingredients: [
      { amount: 2, name: 'egg', unit: 'each' },
      { amount: 1, name: 'mystery leaf', unit: 'handful' },
    ],
    servings: 2,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'incomplete',
    totals: null,
    perServing: null,
    unmatched: [1],
  });
});

testCase('requires authentication before provider access', async () => {
  let providerCalled = false;
  const handler = createCalculateNutritionHandler({
    authenticate: async () => null,
    provider: providerMatching(async () => {
      providerCalled = true;
      return null;
    }),
  });

  const response = await handler(request({ ingredients: [], servings: 2 }, ''));

  assert.equal(response.status, 401);
  assert.equal(providerCalled, false);
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'AUTH_REQUIRED');
});

testCase('rejects missing material quantities before provider access', async () => {
  let providerCalled = false;
  const response = await handlerWith(providerMatching(async () => {
    providerCalled = true;
    return null;
  }))(request({
    ingredients: [{ name: 'egg', unit: 'each' }],
    servings: 2,
  }));

  assert.equal(response.status, 400);
  assert.equal(providerCalled, false);
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'INVALID_INPUT');
});

testCase('nutrition API adapter keeps credentials in its authorization header and validates matches', async () => {
  let seenRequest: Request | undefined;
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://nutrition.invalid/match',
    fetcher: async (input, init) => {
      seenRequest = new Request(input, init);
      return Response.json({
        grams: 50,
        nutrients: { calories: 80, protein: 4, carbohydrates: 2, fat: 6 },
        sourceId: 'provider-123',
        sourceName: 'Egg',
      });
    },
  });
  const ingredient: IngredientInput = { amount: 1, name: 'egg', unit: 'each' };

  const match = await provider.match(ingredient);

  assert.deepEqual(match, {
    grams: 50,
    nutrients: { calories: 80, protein: 4, carbohydrates: 2, fat: 6 },
    sourceId: 'provider-123',
    sourceName: 'Egg',
  });
  assert.equal(seenRequest?.headers.get('authorization'), 'Bearer server-secret');
  assert.deepEqual(await seenRequest?.json(), { ingredient });
});
