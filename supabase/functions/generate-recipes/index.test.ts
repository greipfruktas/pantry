import assert from 'node:assert/strict';

import { recipeFixture, requestFixture } from '../../../src/domain/test-fixtures.ts';
import { RecipeAiProvider, type RecipeAiProviderOptions } from '../_shared/providers/recipe-ai.ts';
import { RecipeProviderError } from '../_shared/providers/recipe.ts';
import { SupabaseGenerationRepository } from './index.ts';
import {
  generatedRecipeCount,
  generationRequestCount,
  invokeGenerate,
  invokeGenerateRequest,
  persistedGeneration,
  persistedRecipeIds,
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

function providerOptions(
  fetcher: typeof fetch,
  limits: { maxResponseBytes?: number; timeoutMs?: number } = {},
): RecipeAiProviderOptions & typeof limits {
  return {
    apiKey: 'test-key',
    endpoint: 'https://provider.invalid/generate',
    fetcher,
    ...limits,
  };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function requestBodyWithByteLength(byteLength: number): string {
  const empty = JSON.stringify({
    ...requestFixture(),
    available: [''],
  });
  const paddingLength = byteLength - new TextEncoder().encode(empty).byteLength;
  assert.ok(paddingLength > 0);
  const body = JSON.stringify({
    ...requestFixture(),
    available: ['a'.repeat(paddingLength)],
  });
  assert.equal(new TextEncoder().encode(body).byteLength, byteLength);
  return body;
}

function requestWithStreamedBody(body: string): Request {
  let sent = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) {
        controller.close();
        return;
      }
      sent = true;
      controller.enqueue(new TextEncoder().encode(body));
    },
  });
  return new Request('http://localhost/generate-recipes', {
    body: stream,
    duplex: 'half',
    headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    method: 'POST',
  } as RequestInit & { duplex: 'half' });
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

testCase('rejects compound and aliased stored allergens before persistence', async () => {
  for (const [allergen, ingredient] of [
    ['peanut', 'peanut butter'], ['milk', 'whole milk'], ['wheat', 'bread'], ['tree nuts', 'almond granola'],
  ]) {
    const response = await invokeGenerate({ allergens: [allergen], available: [ingredient] }, providerReturningOutput({
      recipes: Array.from({ length: 3 }, (_, index) => recipeFixture({
        id: `unsafe-${index}`,
        ingredients: [ingredient],
      })),
    }));
    assert.equal(response.status, 422);
    assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  }
});

testCase('fails closed for ambiguous packaged ingredients without complete composition metadata', async () => {
  const response = await invokeGenerate({ allergens: ['peanut'], available: ['satay sauce'] }, providerReturningOutput({
    recipes: Array.from({ length: 3 }, (_, index) => recipeFixture({
      allergenComposition: { complete: false, contains: [] },
      id: `ambiguous-${index}`,
      ingredients: ['satay sauce'],
    })),
  }));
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

testCase('recipe provider sends Groq strict structured output and extracts assistant JSON', async () => {
  let capturedUrl = '';
  let capturedAuthorization = '';
  let capturedBody: Record<string, unknown> = {};
  const expected = {
    recipes: Array.from({ length: 3 }, (_, index) => recipeFixture({ id: `groq-${index}` })),
  };
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedAuthorization = new Headers(init?.headers).get('authorization') ?? '';
    capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      choices: [{ message: { content: JSON.stringify(expected), role: 'assistant' } }],
    });
  }) as typeof fetch;
  const provider = new RecipeAiProvider({
    apiKey: 'test-key',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    fetcher,
    model: 'openai/gpt-oss-120b',
  });

  const result = await provider.generate({
    ...requestFixture(),
    candidateCount: 3,
    dietaryPreferenceIds: ['vegetarian'],
  });

  assert.deepEqual(result, expected);
  assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(capturedAuthorization, 'Bearer test-key');
  assert.equal(capturedBody.model, 'openai/gpt-oss-120b');
  assert.equal((capturedBody.messages as unknown[]).length, 2);
  const format = capturedBody.response_format as {
    type: string;
    json_schema: {
      name: string;
      strict: boolean;
      schema: { required: string[]; properties: { recipes: { minItems: number; maxItems: number } } };
    };
  };
  assert.equal(format.type, 'json_schema');
  assert.equal(format.json_schema.name, 'pantry_recipe_candidates');
  assert.equal(format.json_schema.strict, true);
  assert.deepEqual(format.json_schema.schema.required, ['recipes']);
  assert.equal(format.json_schema.schema.properties.recipes.minItems, 3);
  assert.equal(format.json_schema.schema.properties.recipes.maxItems, 3);
});

testCase('recipe provider omits approved null ingredient fields but preserves unexpected null fields for validation', async () => {
  const output = {
    recipes: Array.from({ length: 3 }, (_, index) => ({
      ...recipeFixture({ id: `null-field-${index}` }),
      ingredients: [{
        name: 'egg',
        amount: null,
        unit: null,
        classification: null,
        unexpected: null,
      }],
    })),
  };
  const fetcher = (async () => Response.json({
    choices: [{ message: { content: JSON.stringify(output), role: 'assistant' } }],
  })) as typeof fetch;
  const provider = new RecipeAiProvider(providerOptions(fetcher));

  const parsed = await provider.generate({
    ...requestFixture(),
    candidateCount: 3,
    dietaryPreferenceIds: [],
  }) as { recipes: Array<{ ingredients: unknown[] }> };
  assert.deepEqual(parsed.recipes[0].ingredients[0], { name: 'egg', unexpected: null });

  const response = await invokeGenerate({}, provider);

  assert.equal(response.status, 422);
  assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  assert.equal(await generatedRecipeCount(), 0);
});

testCase('recipe provider rejects missing or malformed Groq assistant content', async () => {
  for (const envelope of [
    {},
    { choices: [] },
    { choices: [{ message: {} }] },
    { choices: [{ message: { content: '' } }] },
    { choices: [{ message: { content: '{not-json' } }] },
  ]) {
    const provider = new RecipeAiProvider(providerOptions(
      (async () => Response.json(envelope)) as typeof fetch,
    ));
    await assert.rejects(
      () => provider.generate({ ...requestFixture(), candidateCount: 3, dietaryPreferenceIds: [] }),
      (error) => error instanceof RecipeProviderError && error.code === 'INVALID_OUTPUT',
    );
  }
});

testCase('retries malformed JSON from a successful provider response twice before returning unsafe', async () => {
  let calls = 0;
  const provider = new RecipeAiProvider(providerOptions((async () => {
    calls += 1;
    return Response.json({ choices: [{ message: { content: '{not-json' } }] });
  }) as typeof fetch));

  const response = await invokeGenerate({}, provider);

  assert.equal(response.status, 422);
  assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  assert.equal(calls, 3);
  assert.equal(await generatedRecipeCount(), 0);
});

testCase('aborts a provider request at its deadline and returns unavailable without retrying', async () => {
  let calls = 0;
  let providerWasAborted = false;
  const fetcher = ((_: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(new Response(JSON.stringify({ recipes: [] }))), 40);
      init?.signal?.addEventListener('abort', () => {
        providerWasAborted = true;
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
  }) as typeof fetch;
  const provider = new RecipeAiProvider(providerOptions(fetcher, { timeoutMs: 5 }));

  const response = await invokeGenerate({}, provider);

  assert.equal(response.status, 503);
  assert.equal(await errorCode(response), 'PROVIDER_UNAVAILABLE');
  assert.equal(calls, 1);
  assert.equal(providerWasAborted, true);
});

testCase('provider deadline cancels a stalled response body', async () => {
  let bodyCancelled = false;
  let releaseCancellation: () => void = () => undefined;
  const fetcher = (async () => new Response(new ReadableStream<Uint8Array>({
    cancel() {
      bodyCancelled = true;
      return new Promise<void>((resolve) => {
        releaseCancellation = resolve;
      });
    },
    pull() {
      return new Promise<void>(() => undefined);
    },
  }))) as typeof fetch;
  const provider = new RecipeAiProvider(providerOptions(fetcher, { timeoutMs: 5 }));

  let settled = false;
  const responsePromise = invokeGenerate({}, provider).then((response) => {
    settled = true;
    return response;
  });
  await delay(15);
  const settledBeforeCancellationFinished = settled;
  releaseCancellation();
  const response = await responsePromise;

  assert.equal(response.status, 503);
  assert.equal(await errorCode(response), 'PROVIDER_UNAVAILABLE');
  assert.equal(bodyCancelled, true);
  assert.equal(settledBeforeCancellationFinished, true);
});

testCase('cancels provider response bodies on rate-limit and other non-success statuses', async () => {
  for (const { status, expectedStatus } of [
    { status: 429, expectedStatus: 429 },
    { status: 500, expectedStatus: 503 },
  ]) {
    let bodyCancelled = false;
    let signalAborted = false;
    const fetcher = (async (_: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => {
        signalAborted = true;
      }, { once: true });
      return new Response(new ReadableStream<Uint8Array>({
        cancel() {
          bodyCancelled = true;
        },
        pull(controller) {
          controller.enqueue(new Uint8Array(1));
        },
      }), { status });
    }) as typeof fetch;

    const response = await invokeGenerate({}, new RecipeAiProvider(providerOptions(fetcher)));

    assert.equal(response.status, expectedStatus);
    assert.equal(bodyCancelled, true);
    assert.equal(signalAborted, true);
  }
});

testCase('bounds a streamed successful provider response and retries it as invalid output', async () => {
  let calls = 0;
  let cancelled = 0;
  let aborted = 0;
  let pulls = 0;
  const oversizedGroqEnvelope = new TextEncoder().encode(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ recipes: [] }) } }],
  }));
  const fetcher = (async (_: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    init?.signal?.addEventListener('abort', () => {
      aborted += 1;
    }, { once: true });
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled += 1;
      },
      pull(controller) {
        pulls += 1;
        controller.enqueue(oversizedGroqEnvelope.slice(offset, offset + 8));
        offset += 8;
        if (offset >= oversizedGroqEnvelope.byteLength) controller.close();
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  const provider = new RecipeAiProvider(providerOptions(fetcher, { maxResponseBytes: 32 }));

  const response = await invokeGenerate({}, provider);

  assert.equal(response.status, 422);
  assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  assert.equal(calls, 3);
  assert.equal(cancelled, 3);
  assert.equal(aborted, 3);
  assert.ok(pulls < 3_000);
});

testCase('rejects an oversized chunked request while streaming before reservation or provider access', async () => {
  let cancelled = false;
  let providerCalled = false;
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
    pull(controller) {
      pulls += 1;
      controller.enqueue(new Uint8Array(1_024));
      if (pulls === 1_000) controller.close();
    },
  });
  const request = new Request('http://localhost/generate-recipes', {
    body,
    duplex: 'half',
    headers: {
      authorization: 'Bearer test-token',
      'content-length': 'false',
      'content-type': 'application/json',
    },
    method: 'POST',
  } as RequestInit & { duplex: 'half' });

  const response = await invokeGenerateRequest(request, {
    async generate() {
      providerCalled = true;
      return {};
    },
  });

  assert.equal(response.status, 400);
  assert.equal(await errorCode(response), 'INVALID_INPUT');
  assert.equal(providerCalled, false);
  assert.equal(await generationRequestCount(), 0);
  assert.equal(cancelled, true);
  assert.ok(pulls < 1_000);
});

testCase('does not wait for an oversized request stream cancellation to settle', async () => {
  let releaseCancellation: () => void = () => undefined;
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      return new Promise<void>((resolve) => {
        releaseCancellation = resolve;
      });
    },
    pull(controller) {
      controller.enqueue(new Uint8Array(32_769));
    },
  });
  const request = new Request('http://localhost/generate-recipes', {
    body,
    duplex: 'half',
    headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    method: 'POST',
  } as RequestInit & { duplex: 'half' });

  let settled = false;
  const responsePromise = invokeGenerateRequest(request).then((response) => {
    settled = true;
    return response;
  });
  await delay(10);
  const settledBeforeCancellationFinished = settled;
  releaseCancellation();
  const response = await responsePromise;

  assert.equal(response.status, 400);
  assert.equal(settledBeforeCancellationFinished, true);
});

testCase('accepts exactly 32768 streamed request bytes without a Content-Length header', async () => {
  let providerCalls = 0;
  const response = await invokeGenerateRequest(requestWithStreamedBody(requestBodyWithByteLength(32_768)), {
    async generate() {
      providerCalls += 1;
      return {};
    },
  });

  assert.equal(response.status, 422);
  assert.equal(await errorCode(response), 'UNSAFE_RECIPE');
  assert.equal(providerCalls, 3);
  assert.equal(await generationRequestCount(), 1);
});

testCase('rejects exactly 32769 streamed request bytes without a Content-Length header', async () => {
  let providerCalled = false;
  const response = await invokeGenerateRequest(requestWithStreamedBody(requestBodyWithByteLength(32_769)), {
    async generate() {
      providerCalled = true;
      return {};
    },
  });

  assert.equal(response.status, 400);
  assert.equal(await errorCode(response), 'INVALID_INPUT');
  assert.equal(providerCalled, false);
  assert.equal(await generationRequestCount(), 0);
});

testCase('persists and returns exactly three candidates only after validation', async () => {
  const response = await invokeGenerate({}, providerReturning('egg bowls'));
  const body = await response.json() as { requestId: string; recipes: unknown[] };

  assert.equal(response.status, 200);
  assert.equal(body.requestId, 'request-1');
  assert.equal(body.recipes.length, 3);
  assert.equal(await generatedRecipeCount(), 3);
});

testCase('returns unique persisted UUIDs instead of duplicate provider-controlled IDs', async () => {
  const duplicateProviderId = 'provider-duplicate';
  const response = await invokeGenerate({}, providerReturningOutput({
    recipes: [
      recipeFixture({ id: duplicateProviderId }),
      recipeFixture({ id: duplicateProviderId }),
      recipeFixture({ id: duplicateProviderId }),
    ],
  }));
  const body = await response.json() as { recipes: Array<{ id: string }> };
  const returnedIds = body.recipes.map(({ id }) => id);

  assert.equal(response.status, 200);
  assert.deepEqual(returnedIds, persistedRecipeIds());
  assert.equal(new Set(returnedIds).size, 3);
  assert.ok(returnedIds.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u.test(id)));
  assert.equal(returnedIds.includes(duplicateProviderId), false);
});

testCase('production repository bulk-inserts three recipes and correlates out-of-order selected UUIDs', async () => {
  const providerId = 'provider-duplicate';
  const recipes = [
    recipeFixture({ id: providerId, title: 'First' }),
    recipeFixture({ id: providerId, title: 'Second' }),
    recipeFixture({ id: providerId, title: 'Third' }),
  ];
  const databaseIds = [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333',
  ];
  let insertCalls = 0;
  let insertedRows: unknown;
  let selectedColumns = '';
  const client = {
    from(table: string) {
      assert.equal(table, 'generated_recipes');
      return {
        insert(rows: unknown) {
          insertCalls += 1;
          insertedRows = rows;
          return {
            async select(columns: string) {
              selectedColumns = columns;
              return {
                data: [
                  { id: databaseIds[2], estimate_metadata: { correlation_index: 2 } },
                  { id: databaseIds[0], estimate_metadata: { correlation_index: 0 } },
                  { id: databaseIds[1], estimate_metadata: { correlation_index: 1 } },
                ],
                error: null,
              };
            },
          };
        },
      };
    },
  };
  const repository = new SupabaseGenerationRepository(client as never);

  const persisted = await repository.persistRecipes('request-uuid', recipes);

  assert.equal(insertCalls, 1);
  assert.equal(selectedColumns, 'id, estimate_metadata');
  assert.ok(Array.isArray(insertedRows));
  assert.equal(insertedRows.length, 3);
  assert.deepEqual(insertedRows.map((row) => row.generation_request_id), [
    'request-uuid',
    'request-uuid',
    'request-uuid',
  ]);
  assert.deepEqual(insertedRows.map((row) => row.estimate_metadata.correlation_index), [0, 1, 2]);
  assert.deepEqual(insertedRows.map((row) => row.estimate_metadata.provider_recipe_id), [
    providerId,
    providerId,
    providerId,
  ]);
  assert.deepEqual(persisted.map(({ id }) => id), databaseIds);
  assert.deepEqual(persisted.map(({ title }) => title), ['First', 'Second', 'Third']);
});

testCase('production repository returns no candidates when its single bulk insert fails', async () => {
  let insertedRowCount = 0;
  const client = {
    from() {
      return {
        insert(rows: unknown[]) {
          insertedRowCount = rows.length;
          return {
            async select() {
              return { data: null, error: { message: 'bulk insert failed' } };
            },
          };
        },
      };
    },
  };
  const repository = new SupabaseGenerationRepository(client as never);

  await assert.rejects(
    () => repository.persistRecipes('request-uuid', [
      recipeFixture({ id: 'provider-1' }),
      recipeFixture({ id: 'provider-2' }),
      recipeFixture({ id: 'provider-3' }),
    ]),
    /RECIPE_PERSIST_FAILED/u,
  );
  assert.equal(insertedRowCount, 3);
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
