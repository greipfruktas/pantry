import assert from 'node:assert/strict';

import type { IngredientInput } from '../../../src/domain/ingredients.ts';
import { NutritionProviderError, type NutritionProvider } from '../_shared/providers/nutrition.ts';
import { NutritionApiProvider } from '../_shared/providers/nutrition-api.ts';
import {
  createCalculateNutritionHandler,
  SupabaseNutritionQuota,
  SupabaseSavedRecipeNutritionStore,
  type NutritionQuota,
  type SavedRecipeNutritionStore,
} from './index.ts';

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

function handlerWith(
  provider: NutritionProvider,
  quota: NutritionQuota = { reserve: async () => true },
) {
  return createCalculateNutritionHandler({
    authenticate: async () => ({ client: {}, userId: 'user-1' }),
    createQuota: () => quota,
    provider,
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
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

testCase('returns incomplete provenance and partial values from matched ingredients', async () => {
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
    totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
    perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
    unmatched: [1],
  });
});

testCase('isolates one unavailable provider lookup and preserves partial recipe nutrition', async () => {
  const handler = handlerWith(providerMatching(async (ingredient) => {
    if (ingredient.name === 'tomato') throw new NutritionProviderError('UNAVAILABLE');
    return {
      grams: 100,
      nutrients: { calories: 130, protein: 2.7, carbohydrates: 28, fat: 0.3 },
      sourceId: 'rice-1',
      sourceName: 'Rice, cooked',
    };
  }));
  const response = await handler(request({
    ingredients: [
      { amount: 100, name: 'rice', unit: 'g' },
      { amount: 2, name: 'tomato', unit: 'pcs' },
    ],
    servings: 2,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'incomplete',
    totals: { calories: 130, protein: 2.7, carbohydrates: 28, fat: 0.3 },
    perServing: { calories: 65, protein: 1.35, carbohydrates: 14, fat: 0.15 },
    unmatched: [1],
  });
});

testCase('requires authentication before provider access', async () => {
  let providerCalled = false;
  const handler = createCalculateNutritionHandler({
    authenticate: async () => null,
    createQuota: () => ({ reserve: async () => true }),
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

testCase('USDA adapter converts piece portions to grams and reads macro nutrients per 100 grams', async () => {
  const requests: Request[] = [];
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      if (request.url.includes('/foods/search')) {
        return Response.json({ foods: [{
          dataType: 'Foundation',
          description: 'Egg, whole, raw',
          fdcId: 171287,
          foodNutrients: [
            { nutrientId: 1008, unitName: 'KCAL', value: 143 },
            { nutrientId: 1003, unitName: 'G', value: 12.6 },
            { nutrientId: 1005, unitName: 'G', value: 0.72 },
            { nutrientId: 1004, unitName: 'G', value: 9.51 },
          ],
        }] });
      }
      return Response.json({
        foodPortions: [{ amount: 1, gramWeight: 50, measureUnit: { name: 'large' } }],
      });
    },
  });

  const match = await provider.match({ amount: 2, name: 'egg', unit: 'pcs' });

  assert.deepEqual(match, {
    grams: 100,
    nutrients: { calories: 143, protein: 12.6, carbohydrates: 0.72, fat: 9.51 },
    sourceId: '171287',
    sourceName: 'Egg, whole, raw',
  });
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[1]!.url).searchParams.get('nutrients'), '203,204,205,208');
  assert.equal(new URL(requests[0]!.url).searchParams.get('api_key'), 'server-secret');
  assert.equal(requests[0]!.headers.get('authorization'), null);
  assert.equal((await requests[0]!.json() as { pageSize: number }).pageSize, 3);
});

testCase('USDA adapter converts millilitres through a USDA volume portion', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [{
        dataType: 'Foundation',
        description: 'Oil, olive',
        fdcId: 748608,
        foodNutrients: [
          { nutrientId: 1008, unitName: 'KCAL', value: 884 },
          { nutrientId: 1003, unitName: 'G', value: 0 },
          { nutrientId: 1005, unitName: 'G', value: 0 },
          { nutrientId: 1004, unitName: 'G', value: 100 },
        ],
      }] })
      : Response.json({
        foodPortions: [{ amount: 1, gramWeight: 13.5, measureUnit: { name: 'tablespoon' } }],
      }),
  });

  const match = await provider.match({ amount: 30, name: 'olive oil', unit: 'ml' });

  assert.equal(match?.grams, 27);
});

testCase('USDA adapter converts plain water millilitres without a fragile portion lookup', async () => {
  let requestCount = 0;
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async () => {
      requestCount += 1;
      return Response.json({ foods: [{
        dataType: 'Foundation',
        description: 'Water, bottled, generic',
        fdcId: 789890,
        foodNutrients: [
          { nutrientId: 1008, unitName: 'KCAL', value: 0 },
          { nutrientId: 1003, unitName: 'G', value: 0 },
          { nutrientId: 1005, unitName: 'G', value: 0 },
          { nutrientId: 1004, unitName: 'G', value: 0 },
        ],
      }] });
    },
  });

  const match = await provider.match({ amount: 300, name: 'water', unit: 'ml' });
  const legacyCupMatch = await provider.match({ amount: 1.5, name: 'water', unit: 'cup' });

  assert.equal(match?.grams, 300);
  assert.equal(legacyCupMatch?.grams, 360);
  assert.equal(requestCount, 2);
});

testCase('USDA adapter prefers the closest generic food instead of the first partial match', async () => {
  const nutrients = [
    { nutrientId: 1008, unitName: 'KCAL', value: 143 },
    { nutrientId: 1003, unitName: 'G', value: 12.6 },
    { nutrientId: 1005, unitName: 'G', value: 0.72 },
    { nutrientId: 1004, unitName: 'G', value: 9.51 },
  ];
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [
        { dataType: 'Foundation', description: 'Eggs, Grade A, Large, egg white', fdcId: 747997, foodNutrients: nutrients },
        { dataType: 'SR Legacy', description: 'Egg, whole, raw, fresh', fdcId: 171287, foodNutrients: nutrients },
      ] })
      : Response.json({
        foodPortions: [{ amount: 1, gramWeight: 50, measureUnit: { name: 'large' } }],
      }),
  });

  const match = await provider.match({ amount: 2, name: 'egg', unit: 'pcs' });

  assert.equal(match?.sourceId, '171287');
  assert.equal(match?.sourceName, 'Egg, whole, raw, fresh');
});

testCase('USDA adapter returns unmatched when search results share no ingredient words', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async () => Response.json({ foods: [{
      dataType: 'Foundation',
      description: 'Beef steak, grilled',
      fdcId: 1,
      foodNutrients: [
        { nutrientId: 1008, unitName: 'KCAL', value: 200 },
        { nutrientId: 1003, unitName: 'G', value: 20 },
        { nutrientId: 1005, unitName: 'G', value: 0 },
        { nutrientId: 1004, unitName: 'G', value: 10 },
      ],
    }] }),
  });

  assert.equal(await provider.match({ amount: 10, name: 'mystery leaf', unit: 'g' }), null);
});

testCase('USDA adapter maps malformed search responses to invalid output', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async () => Response.json({ foods: 'not-an-array' }),
  });

  await assert.rejects(
    () => provider.match({ amount: 10, name: 'egg', unit: 'g' }),
    (error: unknown) => error instanceof NutritionProviderError && error.code === 'INVALID_OUTPUT',
  );
});

testCase('USDA adapter treats a missing portion detail as an unmatched ingredient', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [{
        dataType: 'Foundation',
        description: 'Egg, whole, raw',
        fdcId: 171287,
        foodNutrients: [
          { nutrientId: 1008, unitName: 'KCAL', value: 143 },
          { nutrientId: 1003, unitName: 'G', value: 12.6 },
          { nutrientId: 1005, unitName: 'G', value: 0.72 },
          { nutrientId: 1004, unitName: 'G', value: 9.51 },
        ],
      }] })
      : new Response(null, { status: 404 }),
  });

  assert.equal(await provider.match({ amount: 2, name: 'egg', unit: 'pcs' }), null);
});

testCase('USDA adapter treats an unavailable portion detail as unmatched without failing the recipe', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [{
        description: 'Tomato, raw',
        fdcId: 170457,
        foodNutrients: [
          { nutrientId: 1008, value: 18 },
          { nutrientId: 1003, value: 0.9 },
          { nutrientId: 1005, value: 3.9 },
          { nutrientId: 1004, value: 0.2 },
        ],
      }] })
      : new Response(null, { status: 503 }),
  });

  assert.equal(await provider.match({ amount: 2, name: 'tomato', unit: 'pcs' }), null);
});

testCase('USDA adapter ignores unusable USDA portion rows when a valid portion remains', async () => {
  const nutrients = [
    { nutrientId: 1008, value: 18 },
    { nutrientId: 1003, value: 0.9 },
    { nutrientId: 1005, value: 3.9 },
    { nutrientId: 1004, value: 0.2 },
  ];
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [{ description: 'Tomato, raw', fdcId: 170457, foodNutrients: nutrients }] })
      : Response.json({ foodPortions: [
        { amount: 1, gramWeight: null, measureUnit: { name: 'slice' } },
        { amount: 1, gramWeight: 123, measureUnit: { name: 'medium' } },
      ] }),
  });

  assert.equal((await provider.match({ amount: 2, name: 'tomato', unit: 'pcs' }))?.grams, 246);
});

testCase('USDA adapter accepts a bounded full search response larger than the old 32 KB ceiling', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async () => Response.json({
      padding: 'x'.repeat(40_000),
      foods: [{
        dataType: 'Foundation',
        description: 'Rice, white, cooked',
        fdcId: 1,
        foodNutrients: [
          { nutrientId: 1008, unitName: 'KCAL', value: 130 },
          { nutrientId: 1003, unitName: 'G', value: 2.7 },
          { nutrientId: 1005, unitName: 'G', value: 28 },
          { nutrientId: 1004, unitName: 'G', value: 0.3 },
        ],
      }],
    }),
  });

  assert.equal((await provider.match({ amount: 100, name: 'rice', unit: 'g' }))?.grams, 100);
});

testCase('USDA adapter converts legacy cup quantities without allowing new recipes to emit cups', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [{
        dataType: 'Foundation',
        description: 'Rice, white, cooked',
        fdcId: 1,
        foodNutrients: [
          { nutrientId: 1008, unitName: 'KCAL', value: 130 },
          { nutrientId: 1003, unitName: 'G', value: 2.7 },
          { nutrientId: 1005, unitName: 'G', value: 28 },
          { nutrientId: 1004, unitName: 'G', value: 0.3 },
        ],
      }] })
      : Response.json({
        foodPortions: [{ amount: 1, gramWeight: 185, measureUnit: { name: 'cup' } }],
      }),
  });

  assert.equal((await provider.match({ amount: 2, name: 'rice', unit: 'cup' }))?.grams, 370);
});

testCase('USDA adapter accepts a bounded portion response larger than the search ceiling', async () => {
  const nutrients = [
    { nutrientId: 1008, value: 130 },
    { nutrientId: 1003, value: 2.7 },
    { nutrientId: 1005, value: 28 },
    { nutrientId: 1004, value: 0.3 },
  ];
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://api.nal.usda.gov/fdc/v1',
    fetcher: async (input) => String(input).includes('/foods/search')
      ? Response.json({ foods: [{ description: 'Rice, cooked', fdcId: 168878, foodNutrients: nutrients }] })
      : Response.json({
        foodPortions: [{ amount: 1, gramWeight: 185, measureUnit: { name: 'cup' } }],
        padding: 'x'.repeat(300_000),
      }),
  });

  assert.equal((await provider.match({ amount: 1, name: 'rice', unit: 'cup' }))?.grams, 185);
});

testCase('fails closed before JSON serialization for extreme matches and oversized final totals', async () => {
  const extremeResponse = await handlerWith(providerMatching(async () => ({
    grams: Number.MAX_VALUE,
    nutrients: { calories: 1_000, protein: 100, carbohydrates: 100, fat: 100 },
    sourceId: 'extreme-source',
    sourceName: 'Extreme source',
  })))(request({
    ingredients: [{ amount: 1, name: 'egg', unit: 'each' }],
    servings: 2,
  }));
  const aggregateResponse = await handlerWith(providerMatching(async (ingredient) => ({
    grams: 100_000,
    nutrients: { calories: 1_000, protein: 100, carbohydrates: 100, fat: 100 },
    sourceId: ingredient.name,
    sourceName: ingredient.name,
  })))(request({
    ingredients: [
      { amount: 1, name: 'egg', unit: 'each' },
      { amount: 1, name: 'oil', unit: 'ml' },
    ],
    servings: 2,
  }));

  for (const response of [extremeResponse, aggregateResponse]) {
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { error: { code: string } }).error.code, 'PROVIDER_UNAVAILABLE');
  }
});

testCase('returns stable rate limiting after quota reservation and before provider access', async () => {
  const events: string[] = [];
  const handler = createCalculateNutritionHandler({
    authenticate: async () => {
      events.push('authenticate');
      return { client: {}, userId: 'user-1' };
    },
    createQuota: () => ({
      reserve: async (lookupCount) => {
        events.push(`reserve:${lookupCount}`);
        return false;
      },
    }),
    provider: providerMatching(async () => {
      events.push('provider');
      return null;
    }),
  });

  const response = await handler(request({
    ingredients: [{ amount: 1, name: 'egg', unit: 'each' }],
    servings: 2,
  }));

  assert.equal(response.status, 429);
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'RATE_LIMITED');
  assert.deepEqual(events, ['authenticate', 'reserve:1']);
});

testCase('rejects an oversized request before quota reservation or provider access', async () => {
  let quotaCalled = false;
  let providerCalled = false;
  const handle = handlerWith(
    providerMatching(async () => {
      providerCalled = true;
      return null;
    }),
    { reserve: async () => { quotaCalled = true; return true; } },
  );
  const oversized = request({
    ingredients: [{ amount: 1, name: 'x'.repeat(33_000), unit: 'g' }],
    servings: 2,
  });

  const response = await handle(oversized);

  assert.equal(response.status, 400);
  assert.equal(quotaCalled, false);
  assert.equal(providerCalled, false);
});

testCase('nutrition adapter rejects oversized success bodies and bounds stalled responses', async () => {
  const oversized = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://nutrition.invalid/match',
    fetcher: async () => Response.json({ padding: 'x'.repeat(100) }),
    maxResponseBytes: 32,
  });
  await assert.rejects(
    () => oversized.match({ amount: 1, name: 'egg', unit: 'each' }),
    (error: unknown) => error instanceof NutritionProviderError && error.code === 'INVALID_OUTPUT',
  );

  let aborted = false;
  const stalled = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://nutrition.invalid/match',
    fetcher: async (_input, init) => await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    }),
    timeoutMs: 5,
  });
  await assert.rejects(
    () => stalled.match({ amount: 1, name: 'egg', unit: 'each' }),
    (error: unknown) => error instanceof NutritionProviderError && error.code === 'UNAVAILABLE',
  );
  assert.equal(aborted, true);
});

testCase('nutrition adapter maps provider 429 responses to the stable rate-limit code', async () => {
  const provider = new NutritionApiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://nutrition.invalid/match',
    fetcher: async () => new Response(null, { status: 429 }),
  });

  await assert.rejects(
    () => provider.match({ amount: 1, name: 'egg', unit: 'each' }),
    (error: unknown) => error instanceof NutritionProviderError && error.code === 'RATE_LIMITED',
  );
});

testCase('deduplicates exact canonical lookups while preserving unmatched source positions', async () => {
  const providerNames: string[] = [];
  const reservedCounts: number[] = [];
  const response = await handlerWith(
    providerMatching(async (ingredient) => {
      providerNames.push(ingredient.name);
      return ingredient.name.toLowerCase().trim() === 'egg'
        ? null
        : {
          grams: 10,
          nutrients: { calories: 100, protein: 1, carbohydrates: 2, fat: 3 },
          sourceId: 'oil-source',
          sourceName: 'Oil',
        };
    }),
    {
      reserve: async (lookupCount) => {
        reservedCounts.push(lookupCount);
        return true;
      },
    },
  )(request({
    ingredients: [
      { amount: 1, name: 'Egg', unit: 'each' },
      { amount: 10, name: 'oil', unit: 'g' },
      { amount: 1, name: ' egg ', unit: ' EACH ' },
    ],
    servings: 2,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'incomplete',
    totals: { calories: 10, protein: 0.1, carbohydrates: 0.2, fat: 0.3 },
    perServing: { calories: 5, protein: 0.05, carbohydrates: 0.1, fat: 0.15 },
    unmatched: [0, 2],
  });
  assert.deepEqual(reservedCounts, [2]);
  assert.deepEqual(providerNames, ['Egg', 'oil']);
});

testCase('caps simultaneous provider lookups for a large unique request', async () => {
  let active = 0;
  let maxActive = 0;
  const ingredients = Array.from({ length: 10 }, (_, index) => ({
    amount: 1,
    name: `ingredient ${index}`,
    unit: 'g',
  }));
  const response = await handlerWith(providerMatching(async (ingredient) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await delay(5);
    active -= 1;
    return {
      grams: ingredient.amount ?? 0,
      nutrients: { calories: 0, protein: 0, carbohydrates: 0, fat: 0 },
      sourceId: ingredient.name,
      sourceName: ingredient.name,
    };
  }))(request({ ingredients, servings: 2 }));

  assert.equal(response.status, 200);
  assert.equal(maxActive, 4);
});

testCase('production quota reserves the unique lookup count through the authenticated RPC', async () => {
  const calls: Array<{ args: unknown; name: string }> = [];
  const quota = new SupabaseNutritionQuota({
    rpc: async (name: string, args: unknown) => {
      calls.push({ args, name });
      return { data: true, error: null };
    },
  });

  assert.equal(await quota.reserve(3), true);
  assert.deepEqual(calls, [{
    args: { input_lookup_count: 3 },
    name: 'reserve_nutrition_lookups',
  }]);
});

testCase('saved recipe store forwards exact provider matches only through trusted persistence', async () => {
  const userCalls: Array<{ args: Record<string, unknown>; name: string }> = [];
  const trustedCalls: Array<{ args: Record<string, unknown>; name: string }> = [];
  const store = new SupabaseSavedRecipeNutritionStore(
    {
      rpc: async (name, args) => {
        userCalls.push({ args, name });
        return {
          data: {
            ingredients: [{ amount: 2, name: 'tomato', unit: 'each' }],
            servings: 2,
            version: 4,
          },
          error: null,
        };
      },
    },
    {
      rpc: async (name, args) => {
        trustedCalls.push({ args, name });
        return { data: true, error: null };
      },
    },
    'user-1',
  );
  const match = {
    grams: 200,
    nutrients: { calories: 40, protein: 2, carbohydrates: 8, fat: 0 },
    sourceId: 'food-tomato',
    sourceName: 'Tomato',
  };
  const nutrition = {
    status: 'confirmed' as const,
    totals: { calories: 40, protein: 2, carbohydrates: 8, fat: 0 },
    perServing: { calories: 20, protein: 1, carbohydrates: 4, fat: 0 },
    unmatched: [] as [],
  };

  assert.deepEqual(await store.load('11111111-1111-4111-8111-111111111111'), {
    ingredients: [{ amount: 2, name: 'tomato', unit: 'each' }],
    servings: 2,
    version: 4,
  });
  assert.equal(await store.persist({
    expectedVersion: 4,
    matches: [match],
    nutrition,
    recipeId: '11111111-1111-4111-8111-111111111111',
    userId: 'user-1',
  }), true);

  assert.deepEqual(userCalls, [{
    args: { recipe_id: '11111111-1111-4111-8111-111111111111' },
    name: 'get_user_recipe',
  }]);
  assert.deepEqual(trustedCalls, [{
    args: {
      expected_version: 4,
      nutrition,
      nutrition_matches: [match],
      owner_id: 'user-1',
      recipe_id: '11111111-1111-4111-8111-111111111111',
    },
    name: 'persist_recipe_nutrition',
  }]);
});

testCase('saved recipe mode loads server-owned inputs and persists validated nutrition provenance', async () => {
  const events: string[] = [];
  const persisted: Parameters<SavedRecipeNutritionStore['persist']>[0][] = [];
  const store: SavedRecipeNutritionStore = {
    load: async (recipeId) => {
      events.push(`load:${recipeId}`);
      return {
        ingredients: [{ amount: 2, name: 'server egg', unit: 'each' }],
        servings: 2,
        version: 4,
      };
    },
    persist: async (input) => {
      events.push('persist');
      persisted.push(input);
      return true;
    },
  };
  const handler = createCalculateNutritionHandler({
    authenticate: async () => ({ client: {}, userId: 'user-1' }),
    createQuota: () => ({ reserve: async () => true }),
    createSavedRecipeStore: () => store,
    provider: providerMatching(async (ingredient) => {
      events.push(`provider:${ingredient.name}`);
      return {
        grams: 100,
        nutrients: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
        sourceId: 'food-egg',
        sourceName: 'Whole egg',
      };
    }),
  });

  const response = await handler(request({
    recipeId: '11111111-1111-4111-8111-111111111111',
    version: 4,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(events, [
    'load:11111111-1111-4111-8111-111111111111',
    'provider:server egg',
    'persist',
  ]);
  assert.deepEqual(persisted, [{
    expectedVersion: 4,
    matches: [{
      grams: 100,
      nutrients: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      sourceId: 'food-egg',
      sourceName: 'Whole egg',
    }],
    nutrition: {
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    },
    recipeId: '11111111-1111-4111-8111-111111111111',
    userId: 'user-1',
  }]);
});

testCase('saved recipe mode persists incomplete provenance without nutrient values', async () => {
  let persisted: Parameters<SavedRecipeNutritionStore['persist']>[0] | undefined;
  const handler = createCalculateNutritionHandler({
    authenticate: async () => ({ client: {}, userId: 'user-1' }),
    createQuota: () => ({ reserve: async () => true }),
    createSavedRecipeStore: () => ({
      load: async () => ({
        ingredients: [{ amount: 1, name: 'mystery leaf', unit: 'handful' }],
        servings: 2,
        version: 7,
      }),
      persist: async (input) => {
        persisted = input;
        return true;
      },
    }),
    provider: providerMatching(async () => null),
  });

  const response = await handler(request({
    recipeId: '11111111-1111-4111-8111-111111111111',
    version: 7,
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'incomplete', totals: null, perServing: null, unmatched: [0],
  });
  assert.deepEqual(persisted?.nutrition, {
    status: 'incomplete', totals: null, perServing: null, unmatched: [0],
  });
  assert.deepEqual(persisted?.matches, [null]);
});

testCase('saved recipe mode persists missing quantities as incomplete without a paid lookup', async () => {
  let providerCalled = false;
  let reserveCalled = false;
  let persisted: Parameters<SavedRecipeNutritionStore['persist']>[0] | undefined;
  const handler = createCalculateNutritionHandler({
    authenticate: async () => ({ client: {}, userId: 'user-1' }),
    createQuota: () => ({
      reserve: async () => {
        reserveCalled = true;
        return true;
      },
    }),
    createSavedRecipeStore: () => ({
      load: async () => ({ ingredients: [{ name: 'tomato' }], servings: 2, version: 8 }),
      persist: async (input) => {
        persisted = input;
        return true;
      },
    }),
    provider: providerMatching(async () => {
      providerCalled = true;
      return null;
    }),
  });

  const response = await handler(request({
    recipeId: '11111111-1111-4111-8111-111111111111',
    version: 8,
  }));

  assert.equal(response.status, 200);
  assert.equal(providerCalled, false);
  assert.equal(reserveCalled, false);
  assert.deepEqual(await response.json(), {
    status: 'incomplete', totals: null, perServing: null, unmatched: [0],
  });
  assert.deepEqual(persisted?.matches, [null]);
});
