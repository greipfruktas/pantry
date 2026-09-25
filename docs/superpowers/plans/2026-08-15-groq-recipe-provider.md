# Groq Recipe Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the hosted Find recipes flow return three validated recipe suggestions through Groq's free tier.

**Architecture:** Keep the existing authenticated `generate-recipes` Edge Function and `RecipeProvider` interface. Replace the placeholder provider wire format with a focused Groq Chat Completions adapter that requests strict JSON-schema output, extracts the assistant JSON, and passes it through the existing retry, allergen, validation, and persistence pipeline.

**Tech Stack:** TypeScript, Deno Edge Functions, native Fetch API, Zod domain validation, Supabase CLI, Groq OpenAI-compatible Chat Completions API.

## Global Constraints

- Recipe generation only; photo recognition and nutrition provider configuration stay out of scope.
- Use `https://api.groq.com/openai/v1/chat/completions` and `openai/gpt-oss-120b`.
- Keep `RECIPE_AI_API_KEY` only in Supabase Edge Function secrets; never write it to repository files, Vercel, logs, test output, browser storage, or chat.
- Require exactly three recipes and keep existing server-side validation authoritative.
- Preserve existing deadline, response-size, retry, allergen, rate-limit, and all-or-nothing persistence behavior.
- Map provider 429 to `RATE_LIMITED`; map missing config, transport, timeout, and non-429 provider failures to `PROVIDER_UNAVAILABLE`.

---

### Task 1: Translate the provider boundary to Groq Chat Completions

**Files:**
- Modify: `supabase/functions/_shared/providers/recipe-ai.ts`
- Modify: `supabase/functions/generate-recipes/index.test.ts`

**Interfaces:**
- Consumes: `RecipeProviderRequest` from `supabase/functions/_shared/providers/recipe.ts` and the existing `RecipeAiProviderOptions` constructor contract.
- Produces: `RecipeAiProvider.generate(request): Promise<unknown>` returning the parsed object from `choices[0].message.content`.

- [ ] **Step 1: Add a failing request-shape and success-envelope test**

Add this test beside the existing provider tests in `supabase/functions/generate-recipes/index.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
deno test --allow-env --filter "recipe provider sends Groq" supabase/functions/generate-recipes/index.test.ts
```

Expected: FAIL because the current adapter sends its custom request object and parses the entire provider envelope instead of `choices[0].message.content`.

- [ ] **Step 3: Implement the minimal Groq request builder and envelope parser**

In `recipe-ai.ts`, introduce private serializable types and helpers with these signatures:

```ts
interface GroqChatCompletion {
  choices?: Array<{ message?: { content?: unknown } }>;
}

function groqRequestBody(request: RecipeProviderRequest, model: string | undefined): Record<string, unknown>;
function parseGroqCompletion(value: unknown): unknown;
```

`groqRequestBody` must return:

```ts
{
  model,
  messages: [
    {
      role: 'system',
      content: 'Generate safe pantry recipes. Follow the supplied JSON schema exactly. Use only available ingredients, implicit water, and explicitly optional ingredients when allowed. Declare complete canonical allergen composition for every recipe.',
    },
    {
      role: 'user',
      content: JSON.stringify({
        ingredients: request.available,
        servings: request.requestedServings,
        allowOptional: request.allowOptional,
        allergens: request.allergens,
        dietaryPreferences: request.dietaryPreferenceIds,
        candidateCount: 3,
      }),
    },
  ],
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'pantry_recipe_candidates',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['recipes'],
        properties: {
          recipes: {
            type: 'array',
            minItems: 3,
            maxItems: 3,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'title', 'servings', 'ingredients', 'steps', 'nutrition', 'allergenComposition', 'excludedAllergens'],
              properties: {
                id: { type: 'string', minLength: 1 },
                title: { type: 'string', minLength: 1 },
                servings: { type: 'number', exclusiveMinimum: 0 },
                ingredients: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['name', 'classification', 'amount', 'unit'],
                    properties: {
                      name: { type: 'string', minLength: 1 },
                      classification: { type: ['string', 'null'], enum: ['optional', null] },
                      amount: { type: ['number', 'null'], minimum: 0 },
                      unit: { type: ['string', 'null'] },
                    },
                  },
                },
                steps: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
                nutrition: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['status', 'totals', 'perServing', 'unmatched'],
                  properties: {
                    status: { type: 'string', enum: ['incomplete'] },
                    totals: { type: 'null' },
                    perServing: { type: 'null' },
                    unmatched: { type: 'array', items: { type: 'integer', minimum: 0 } },
                  },
                },
                allergenComposition: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['complete', 'contains'],
                  properties: {
                    complete: { type: 'boolean' },
                    contains: { type: 'array', items: { type: 'string', minLength: 1 } },
                  },
                },
                excludedAllergens: { type: 'array', items: { type: 'string', minLength: 1 } },
              },
            },
          },
        },
      },
    },
  },
}
```

Normalize provider ingredient `null` amount/unit/classification fields to omitted values before returning them, so they satisfy the existing `IngredientInputSchema`. `parseGroqCompletion` must throw `new RecipeProviderError('INVALID_OUTPUT')` unless the envelope contains a non-empty string at `choices[0].message.content` that parses as JSON.

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```bash
deno test --allow-env --filter "recipe provider sends Groq" supabase/functions/generate-recipes/index.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit the request translation**

```bash
git add supabase/functions/_shared/providers/recipe-ai.ts supabase/functions/generate-recipes/index.test.ts
git commit -m "feat: connect recipe generation to Groq"
```

---

### Task 2: Preserve bounded failure behavior for Groq envelopes

**Files:**
- Modify: `supabase/functions/generate-recipes/index.test.ts`
- Modify: `supabase/functions/_shared/providers/recipe-ai.ts`

**Interfaces:**
- Consumes: `parseGroqCompletion(value: unknown): unknown` and existing `RecipeProviderError` codes.
- Produces: stable invalid-output, rate-limit, timeout, cancellation, and body-size behavior through the unchanged `RecipeProvider` interface.

- [ ] **Step 1: Add failing malformed-envelope regression cases**

```ts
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
```

Update the existing malformed-JSON generation test so its fake success response is a valid Groq envelope whose `message.content` is `{not-json`. Update the oversized-response test so the streamed bytes form/overflow a Groq envelope rather than the old raw recipe body.

- [ ] **Step 2: Run the provider failure tests and verify RED**

Run:

```bash
deno test --allow-env --filter "recipe provider|malformed JSON|deadline|cancels provider|bounds a streamed" supabase/functions/generate-recipes/index.test.ts
```

Expected: at least the new malformed-envelope test FAILS until every invalid envelope maps to `INVALID_OUTPUT`; existing deadline, 429, cancellation, and size-bound tests must remain green or expose an adapter regression.

- [ ] **Step 3: Complete minimal envelope/error handling**

Ensure `RecipeAiProvider.generate`:

```ts
const envelope = JSON.parse(text) as unknown;
return parseGroqCompletion(envelope);
```

Keep existing behavior unchanged around it:

```ts
if (response.status === 429) throw new RecipeProviderError('RATE_LIMITED');
if (!response.ok) throw new RecipeProviderError('UNAVAILABLE');
```

Body parsing, JSON parsing, missing content, and content JSON parsing must map to `INVALID_OUTPUT`; transport errors and aborts must map to `UNAVAILABLE`.

- [ ] **Step 4: Run the focused Edge suite**

Run:

```bash
deno test --allow-env supabase/functions/generate-recipes/index.test.ts
```

Expected: all generation Edge tests PASS, including three retries for invalid provider output and one attempt for provider unavailability.

- [ ] **Step 5: Commit bounded Groq failures**

```bash
git add supabase/functions/_shared/providers/recipe-ai.ts supabase/functions/generate-recipes/index.test.ts
git commit -m "test: bound Groq recipe provider failures"
```

---

### Task 3: Document secure free-tier configuration and verify the complete tree

**Files:**
- Modify: `docs/release-checklist.md`
- Modify: `.env.example` if it exists; otherwise create `.env.functions.example`

**Interfaces:**
- Consumes: environment names read by `createRecipeAiProviderFromEnvironment()`.
- Produces: an operator-only configuration contract for `RECIPE_AI_API_KEY`, `RECIPE_AI_API_URL`, and `RECIPE_AI_MODEL` without real secret values.

- [ ] **Step 1: Add the exact operator configuration**

Document these non-secret values and the secret-entry boundary:

```text
RECIPE_AI_API_URL=https://api.groq.com/openai/v1/chat/completions
RECIPE_AI_MODEL=openai/gpt-oss-120b
```

Document `RECIPE_AI_API_KEY` separately as a value that must be entered directly in Supabase Edge Function secrets and never committed.

Add a release-checklist item requiring confirmation that the key exists only as a Supabase secret and that the project remains on Groq's Free plan.

- [ ] **Step 2: Run complete local verification**

Run:

```bash
npm test
npm run test:edge
npm run typecheck
git diff --check
```

Expected: all commands exit 0; the test summaries show zero failures.

- [ ] **Step 3: Inspect tracked changes for credential leaks**

Run:

```bash
git diff --cached
git diff
git status --short
```

Expected: no string beginning with a real provider-key prefix, no bearer token, and no untracked secret file.

- [ ] **Step 4: Commit deployment documentation**

```bash
git add docs/release-checklist.md .env.example .env.functions.example
git commit -m "docs: add Groq recipe deployment settings"
```

Stage only the example file that exists after Step 1; do not create both example files.

---

### Task 4: Deploy and verify the hosted recipe journey

**Files:**
- Deploy: `supabase/functions/generate-recipes/index.ts`
- Deploy dependency: `supabase/functions/_shared/providers/recipe-ai.ts`
- No tracked secret files.

**Interfaces:**
- Consumes: the user's Groq key entered directly in Supabase and the fixed endpoint/model values.
- Produces: hosted `generate-recipes` responses containing exactly three persisted recipes.

- [ ] **Step 1: Deploy code before configuring the key**

Run:

```bash
npx supabase functions deploy generate-recipes --project-ref mmftmfxzedcmaelyhire --use-api --no-verify-jwt
```

Expected: deployment succeeds and the function reports ACTIVE.

- [ ] **Step 2: Have the user enter the Groq key directly in Supabase**

In Supabase Dashboard → Project `mmftmfxzedcmaelyhire` → Edge Functions → Secrets, add:

```text
RECIPE_AI_API_URL=https://api.groq.com/openai/v1/chat/completions
RECIPE_AI_MODEL=openai/gpt-oss-120b
```

Add `RECIPE_AI_API_KEY` in the same dashboard form by pasting the Groq key directly into its value field.

The agent must not ask the user to paste the key into chat, terminal output, a repository file, or a browser field controlled by the agent.

- [ ] **Step 3: Verify secret names only**

Run:

```bash
npx supabase secrets list --project-ref mmftmfxzedcmaelyhire --agent no
```

Expected: all three `RECIPE_AI_*` names appear with digests; no secret values are printed.

- [ ] **Step 4: Run the production user journey**

On `https://pantry-recipe-livid.vercel.app`:

1. Sign in with a temporary test account.
2. Add `eggs`, `tomato`, and `rice`.
3. Set servings to `2` and leave optional ingredients disabled.
4. Select **Find recipes**.
5. Confirm exactly three recipe cards render and each opens to quantities and ordered steps.
6. Confirm browser error logs contain no provider credential or raw provider response.
7. Delete the temporary account and its generated data through Profile → Delete account.

Expected: three safe recipes appear without `PROVIDER_UNAVAILABLE`; unavailable non-water ingredients do not appear.

- [ ] **Step 5: Push the completed implementation**

```bash
git push origin feature/pantry-recipe-mvp
```

Expected: the remote branch includes every implementation and documentation commit; the existing pull request updates automatically.
