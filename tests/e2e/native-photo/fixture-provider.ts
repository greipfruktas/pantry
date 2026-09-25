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

function recipeRequestFromGroqRequest(value: unknown): FixtureRecipeRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const messages = (value as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return null;
  const userMessage = messages.find((message) => (
    typeof message === 'object' && message !== null &&
    (message as { role?: unknown }).role === 'user'
  ));
  if (!userMessage || typeof (userMessage as { content?: unknown }).content !== 'string') {
    return null;
  }

  let request: { candidateCount?: unknown; ingredients?: unknown; servings?: unknown };
  try {
    request = JSON.parse((userMessage as { content: string }).content) as {
      candidateCount?: unknown;
      ingredients?: unknown;
      servings?: unknown;
    };
  } catch {
    return null;
  }

  const { candidateCount, ingredients, servings } = request;
  return candidateCount === 3 &&
    Array.isArray(ingredients) &&
    ingredients.length > 0 &&
    ingredients.every((ingredient) => (
      typeof ingredient === 'string' && ingredient.trim().length > 0
    )) &&
    typeof servings === 'number' &&
    Number.isFinite(servings) &&
    servings > 0
    ? { candidateCount, ingredients, requestedServings: servings }
    : null;
}

function isVisionGroqRequest(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const body = value as {
    messages?: unknown;
    response_format?: unknown;
  };
  if (!Array.isArray(body.messages)) return false;
  const userMessage = body.messages.find((message) => (
    typeof message === 'object' && message !== null &&
    (message as { role?: unknown }).role === 'user'
  ));
  if (!userMessage) return false;
  const content = (userMessage as { content?: unknown }).content;
  if (!Array.isArray(content)) return false;
  const image = content.find((part) => (
    typeof part === 'object' && part !== null &&
    (part as { type?: unknown }).type === 'image_url'
  )) as { image_url?: { url?: unknown } } | undefined;
  return typeof image?.image_url?.url === 'string' &&
    image.image_url.url.startsWith('data:image/') &&
    (body.response_format as { type?: unknown } | undefined)?.type === 'json_object';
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
      if (!isVisionGroqRequest(body)) {
        return json({ error: 'invalid_request' }, 400);
      }
      return json({ choices: [{ message: {
        content: JSON.stringify({ candidates: FIXTURE_CANDIDATES }),
        role: 'assistant',
      } }] });
    }

    if (pathname === '/recipes') {
      const recipeRequest = recipeRequestFromGroqRequest(body);
      if (!recipeRequest) return json({ error: 'invalid_request' }, 400);
      const joinedIngredients = recipeRequest.ingredients.join(' and ');
      const recipes = {
        recipes: Array.from({ length: recipeRequest.candidateCount }, (_, index) => ({
          id: `fixture-recipe-${index + 1}`,
          ingredients: recipeRequest.ingredients.map((name) => ({ amount: 1, name, unit: 'g' })),
          nutrition: {
            perServing: null,
            status: 'incomplete',
            totals: null,
            unmatched: [],
          },
          servings: recipeRequest.requestedServings,
          steps: ['Combine the fixture ingredients and serve.'],
          title: `Fixture ${joinedIngredients} Bowl ${index + 1}`,
        })),
      };
      return json({ choices: [{ message: { content: JSON.stringify(recipes) } }] });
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
