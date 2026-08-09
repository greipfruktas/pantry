const FIXTURE_CANDIDATES = [
  { confidence: 0.96, name: 'Tomato' },
  { confidence: 0.91, name: 'Basil' },
] as const;

interface FixtureRecipeRequest {
  candidateCount: number;
  ingredients: string[];
  requestedServings: number;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    headers: { 'content-type': 'application/json' },
    status,
  });
}

function validRecipeRequest(value: unknown): value is FixtureRecipeRequest {
  if (typeof value !== 'object' || value === null) return false;
  const request = value as Partial<FixtureRecipeRequest>;
  return request.candidateCount === 3 &&
    Array.isArray(request.ingredients) &&
    request.ingredients.length > 0 &&
    request.ingredients.every((ingredient) => (
      typeof ingredient === 'string' && ingredient.trim().length > 0
    )) &&
    typeof request.requestedServings === 'number' &&
    Number.isFinite(request.requestedServings) &&
    request.requestedServings > 0;
}

async function parsedJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/**
 * A deterministic local HTTP boundary used only by the native E2E harness.
 * Production code still talks through the real, credentialed provider adapters.
 */
export function createFixtureProviderHandler(fixtureKey: string) {
  if (!fixtureKey) throw new Error('E2E_FIXTURE_PROVIDER_KEY is required');

  return async function handleFixtureProvider(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/health' && request.method === 'GET') {
      return json({ status: 'ok' });
    }
    if (request.method !== 'POST') return json({ error: 'not_found' }, 404);
    if (request.headers.get('authorization') !== `Bearer ${fixtureKey}`) {
      return json({ error: 'unauthorized' }, 401);
    }

    const body = await parsedJson(request);
    if (pathname === '/vision') {
      if (typeof body !== 'object' || body === null || !('image' in body)) {
        return json({ error: 'invalid_request' }, 400);
      }
      return json({ candidates: FIXTURE_CANDIDATES });
    }

    if (pathname === '/recipes') {
      if (!validRecipeRequest(body)) return json({ error: 'invalid_request' }, 400);
      const joinedIngredients = body.ingredients.join(' and ');
      return json({
        recipes: Array.from({ length: body.candidateCount }, (_, index) => ({
          id: `fixture-recipe-${index + 1}`,
          ingredients: body.ingredients.map((name) => ({ amount: 1, name, unit: 'item' })),
          nutrition: {
            perServing: null,
            status: 'incomplete',
            totals: null,
            unmatched: [],
          },
          servings: body.requestedServings,
          steps: ['Combine the fixture ingredients and serve.'],
          title: `Fixture ${joinedIngredients} Bowl ${index + 1}`,
        })),
      });
    }

    return json({ error: 'not_found' }, 404);
  };
}

interface FixtureRuntime {
  env: { get(name: string): string | undefined };
  serve(
    options: { hostname: string; port: number },
    handler: (request: Request) => Promise<Response>,
  ): void;
}

const runtime = (globalThis as typeof globalThis & { Deno?: FixtureRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && runtime) {
  const fixtureKey = runtime.env.get('E2E_FIXTURE_PROVIDER_KEY');
  const port = Number(runtime.env.get('E2E_FIXTURE_PROVIDER_PORT') ?? '54329');
  if (!fixtureKey) throw new Error('E2E_FIXTURE_PROVIDER_KEY is required');
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('E2E_FIXTURE_PROVIDER_PORT must be a valid port');
  }
  runtime.serve(
    { hostname: '0.0.0.0', port },
    createFixtureProviderHandler(fixtureKey),
  );
}
