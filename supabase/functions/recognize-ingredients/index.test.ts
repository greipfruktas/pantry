import assert from 'node:assert/strict';

import {
  createVisionAiProviderFromEnvironment,
  VisionAiProvider,
} from '../_shared/providers/vision-ai.ts';
import { VisionProviderError, type VisionProvider } from '../_shared/providers/vision.ts';
import {
  jpegWithDimensions,
  PNG_ICCP_BOMB_BYTES,
  PNG_IDAT_BOMB_BYTES,
  VALID_JPEG_BYTES,
  VALID_PNG_BYTES,
} from '../_test/image-fixtures.ts';
import {
  createRecognizeIngredientsHandler,
  type RecognitionRepository,
} from './index.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCAN_ID = '11111111-1111-4111-8111-111111111111';
const JPEG_BYTES = VALID_JPEG_BYTES;

function request(storagePath = `${USER_ID}/scan.jpg`, authorization = 'Bearer test-token') {
  return new Request('http://localhost/recognize-ingredients', {
    body: JSON.stringify({ storagePath }),
    headers: { authorization, 'content-type': 'application/json' },
    method: 'POST',
  });
}

function repository(overrides: Partial<RecognitionRepository> = {}): RecognitionRepository {
  return {
    completeScan: async () => undefined,
    createScan: async () => ({ scanId: SCAN_ID }),
    downloadImage: async () => JPEG_BYTES,
    failScan: async () => undefined,
    inspectImage: async () => ({ mimeType: 'image/jpeg', size: JPEG_BYTES.byteLength }),
    ...overrides,
  };
}

function provider(output: unknown = {
  candidates: [{ confidence: 0.82, name: 'tomato' }],
}): VisionProvider {
  return { recognize: async () => output };
}

function handler(options: {
  authenticated?: boolean;
  provider?: VisionProvider;
  repository?: RecognitionRepository;
  timeoutMs?: number;
} = {}) {
  const selectedRepository = options.repository ?? repository();
  return createRecognizeIngredientsHandler({
    authenticate: async () => options.authenticated === false
      ? null
      : { client: {}, userId: USER_ID },
    createRepository: () => selectedRepository,
    createQuota: () => ({ reserve: async () => true }),
    provider: options.provider ?? provider(),
    timeoutMs: options.timeoutMs,
  });
}

async function errorCode(response: Response): Promise<string | undefined> {
  const body = await response.json() as { error?: { code?: string } };
  return body.error?.code;
}

testCase('requires authentication before inspecting storage or calling the provider', async () => {
  let inspected = false;
  let providerCalled = false;
  const response = await handler({
    authenticated: false,
    provider: { recognize: async () => { providerCalled = true; } },
    repository: repository({ inspectImage: async () => { inspected = true; return null; } }),
  })(request());

  assert.equal(response.status, 401);
  assert.equal(await errorCode(response), 'AUTH_REQUIRED');
  assert.equal(inspected, false);
  assert.equal(providerCalled, false);
});

testCase('passes the handler deadline into authentication so its transport is cancelled', async () => {
  let authenticationAborted = false;
  const handle = createRecognizeIngredientsHandler({
    authenticate: async (_request, signal) => await new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        authenticationAborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    }),
    createRepository: () => repository(),
    createQuota: () => ({ reserve: async () => true }),
    provider: provider(),
    timeoutMs: 5,
  });

  const response = await handle(request());

  assert.equal(response.status, 503);
  assert.equal(await errorCode(response), 'PROVIDER_UNAVAILABLE');
  assert.equal(authenticationAborted, true);
});

testCase('reserves the per-user photo quota before storage or provider work', async () => {
  let providerCalled = false;
  let scanCreated = false;
  const handle = createRecognizeIngredientsHandler({
    authenticate: async () => ({ client: {}, userId: USER_ID }),
    createQuota: () => ({ reserve: async () => false }),
    createRepository: () => repository({ createScan: async () => { scanCreated = true; return { scanId: SCAN_ID }; } }),
    provider: { recognize: async () => { providerCalled = true; return { candidates: [] }; } },
  });

  const response = await handle(request());
  assert.equal(response.status, 429);
  assert.equal(await errorCode(response), 'RATE_LIMITED');
  assert.equal(scanCreated, false);
  assert.equal(providerCalled, false);
});

testCase('rejects paths outside the authenticated owner folder before storage access', async () => {
  let inspected = false;
  const response = await handler({
    repository: repository({ inspectImage: async () => { inspected = true; return null; } }),
  })(request('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/scan.jpg'));

  assert.equal(response.status, 400);
  assert.equal(await errorCode(response), 'INVALID_INPUT');
  assert.equal(inspected, false);
});

testCase('rejects invalid MIME metadata and oversized stored images before downloading or provider access', async () => {
  for (const metadata of [
    { mimeType: 'text/plain', size: JPEG_BYTES.byteLength },
    { mimeType: 'image/jpeg', size: 4_194_305 },
  ]) {
    let downloaded = false;
    let providerCalled = false;
    const response = await handler({
      provider: { recognize: async () => {
        providerCalled = true;
        return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
      } },
      repository: repository({
        downloadImage: async () => { downloaded = true; return JPEG_BYTES; },
        inspectImage: async () => metadata,
      }),
    })(request());

    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), 'INVALID_INPUT');
    assert.equal(downloaded, false);
    assert.equal(providerCalled, false);
  }
});

testCase('creates a tracked scan before inspection and marks invalid stored objects failed', async () => {
  const events: string[] = [];
  const response = await handler({
    repository: repository({
      createScan: async () => {
        events.push('create');
        return { scanId: SCAN_ID };
      },
      failScan: async () => { events.push('fail'); },
      inspectImage: async () => {
        events.push('inspect');
        return { mimeType: 'text/plain', size: 4 };
      },
    }),
  })(request());

  assert.equal(response.status, 400);
  assert.deepEqual(events, ['create', 'inspect', 'fail']);
});

testCase('marks a MIME-spoofed tracked scan failed without calling the provider', async () => {
  let created = false;
  let failed = false;
  let providerCalled = false;
  const response = await handler({
    provider: { recognize: async () => {
      providerCalled = true;
      return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
    } },
    repository: repository({
      createScan: async () => { created = true; return { scanId: SCAN_ID }; },
      downloadImage: async () => new TextEncoder().encode('not a jpeg'),
      failScan: async () => { failed = true; },
      inspectImage: async () => ({ mimeType: 'image/jpeg', size: 10 }),
    }),
  })(request());

  assert.equal(response.status, 400);
  assert.equal(created, true);
  assert.equal(failed, true);
  assert.equal(providerCalled, false);
});

testCase('accepts complete decodable JPEG and PNG images before provider access', async () => {
  for (const fixture of [
    { bytes: VALID_JPEG_BYTES, mimeType: 'image/jpeg' },
    { bytes: VALID_PNG_BYTES, mimeType: 'image/png' },
  ] as const) {
    let providerCalled = false;
    const response = await handler({
      provider: { recognize: async () => {
        providerCalled = true;
        return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
      } },
      repository: repository({
        downloadImage: async () => fixture.bytes,
        inspectImage: async () => ({ mimeType: fixture.mimeType, size: fixture.bytes.byteLength }),
      }),
    })(request(fixture.mimeType === 'image/png' ? `${USER_ID}/scan.png` : undefined));

    assert.equal(response.status, 200);
    assert.equal(providerCalled, true);
  }
});

testCase('rejects truncated and valid-prefix garbage images before provider access', async () => {
  for (const fixture of [
    { bytes: VALID_JPEG_BYTES.slice(0, -2), mimeType: 'image/jpeg' },
    { bytes: VALID_PNG_BYTES.slice(0, -8), mimeType: 'image/png' },
    { bytes: VALID_PNG_BYTES, mimeType: 'image/jpeg' },
    { bytes: VALID_JPEG_BYTES, mimeType: 'image/png' },
    { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02]), mimeType: 'image/jpeg' },
    {
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
      mimeType: 'image/png',
    },
  ] as const) {
    let providerCalled = false;
    const response = await handler({
      provider: { recognize: async () => {
        providerCalled = true;
        return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
      } },
      repository: repository({
        downloadImage: async () => fixture.bytes,
        inspectImage: async () => ({ mimeType: fixture.mimeType, size: fixture.bytes.byteLength }),
      }),
    })(request(fixture.mimeType === 'image/png' ? `${USER_ID}/scan.png` : undefined));

    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), 'INVALID_INPUT');
    assert.equal(providerCalled, false);
  }
});

testCase('rejects a valid JPEG followed by garbage and a second EOI before provider access', async () => {
  const jpegWithTrailingPayload = new Uint8Array([
    ...VALID_JPEG_BYTES,
    0x61,
    0x74,
    0x74,
    0x61,
    0x63,
    0x6b,
    0xff,
    0xd9,
  ]);
  let providerCalled = false;
  const response = await handler({
    provider: { recognize: async () => {
      providerCalled = true;
      return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
    } },
    repository: repository({
      downloadImage: async () => jpegWithTrailingPayload,
      inspectImage: async () => ({
        mimeType: 'image/jpeg',
        size: jpegWithTrailingPayload.byteLength,
      }),
    }),
  })(request());

  assert.equal(response.status, 400);
  assert.equal(await errorCode(response), 'INVALID_INPUT');
  assert.equal(providerCalled, false);
});

testCase('rejects oversized decoded dimensions before provider access', async () => {
  for (const oversized of [
    jpegWithDimensions(4_097, 1),
    jpegWithDimensions(3_000, 3_000),
  ]) {
    let providerCalled = false;
    const response = await handler({
      provider: { recognize: async () => {
        providerCalled = true;
        return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
      } },
      repository: repository({
        downloadImage: async () => oversized,
        inspectImage: async () => ({ mimeType: 'image/jpeg', size: oversized.byteLength }),
      }),
    })(request());

    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), 'INVALID_INPUT');
    assert.equal(providerCalled, false);
  }
});

testCase('rejects PNG decompression bombs before provider access', async () => {
  for (const bomb of [PNG_IDAT_BOMB_BYTES, PNG_ICCP_BOMB_BYTES]) {
    let providerCalled = false;
    const response = await handler({
      provider: { recognize: async () => {
        providerCalled = true;
        return { candidates: [{ confidence: 0.8, name: 'tomato' }] };
      } },
      repository: repository({
        downloadImage: async () => bomb,
        inspectImage: async () => ({ mimeType: 'image/png', size: bomb.byteLength }),
      }),
    })(request(`${USER_ID}/scan.png`));

    assert.equal(response.status, 400);
    assert.equal(await errorCode(response), 'INVALID_INPUT');
    assert.equal(providerCalled, false);
  }
});

testCase('persists validated editable candidates and keeps low-confidence results', async () => {
  const events: string[] = [];
  let persistedCandidates: unknown;
  const response = await handler({
    provider: {
      recognize: async () => {
        events.push('provider');
        return {
          candidates: [
            { confidence: 0.82, name: ' Tomato ' },
            { confidence: 0.7, name: 'tomato' },
            { confidence: 0.21, name: 'Basil' },
          ],
          providerDebug: 'must not pass through',
        };
      },
    },
    repository: repository({
      completeScan: async (_scanId, candidates) => {
        events.push('complete');
        persistedCandidates = candidates;
      },
      createScan: async () => {
        events.push('create');
        return { scanId: SCAN_ID };
      },
      downloadImage: async () => {
        events.push('download');
        return JPEG_BYTES;
      },
      inspectImage: async () => {
        events.push('inspect');
        return { mimeType: 'image/jpeg', size: JPEG_BYTES.byteLength };
      },
    }),
  })(request());
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body, {
    candidates: [
      { confidence: 0.82, name: 'Tomato' },
      { confidence: 0.21, name: 'Basil' },
    ],
    scanId: SCAN_ID,
  });
  assert.deepEqual(persistedCandidates, (body as { candidates: unknown }).candidates);
  assert.deepEqual(events, ['create', 'inspect', 'download', 'provider', 'complete']);
});

testCase('keeps the highest-confidence candidate for equivalent normalized names', async () => {
  const response = await handler({
    provider: provider({
      candidates: [
        { confidence: 0.31, name: ' Tomato ' },
        { confidence: 0.91, name: 'tomato' },
      ],
    }),
  })(request());

  assert.equal(response.status, 200);
  assert.deepEqual((await response.json() as { candidates: unknown }).candidates, [
    { confidence: 0.91, name: 'tomato' },
  ]);
});

testCase('marks a created scan failed when provider output is invalid', async () => {
  const failedIds: string[] = [];
  const response = await handler({
    provider: provider({ candidates: [{ confidence: 7, name: 'tomato' }] }),
    repository: repository({ failScan: async (scanId) => { failedIds.push(scanId); } }),
  })(request());

  assert.equal(response.status, 503);
  assert.equal(await errorCode(response), 'PROVIDER_UNAVAILABLE');
  assert.deepEqual(failedIds, [SCAN_ID]);
});

testCase('bounds the full handler and fails a tracked scan when storage stalls', async () => {
  const events: string[] = [];
  const startedAt = Date.now();
  const response = await handler({
    repository: repository({
      createScan: async () => {
        events.push('create');
        return { scanId: SCAN_ID };
      },
      failScan: async () => { events.push('fail'); },
      inspectImage: async (_storagePath, signal) => {
        events.push('inspect');
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => resolve({ mimeType: 'image/jpeg', size: JPEG_BYTES.byteLength }),
            40,
          );
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          }, { once: true });
        });
      },
    }),
    timeoutMs: 5,
  })(request());

  assert.equal(response.status, 503);
  assert.equal(await errorCode(response), 'PROVIDER_UNAVAILABLE');
  assert.ok(Date.now() - startedAt < 35);
  assert.deepEqual(events, ['create', 'inspect', 'fail']);
});

testCase('vision adapter sends a Groq multimodal request and extracts assistant JSON', async () => {
  let seenRequest: Request | undefined;
  const adapter = new VisionAiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://vision.invalid/recognize',
    fetcher: async (input, init) => {
      seenRequest = new Request(input, init);
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ candidates: [{ confidence: 0.8, name: 'tomato' }] }),
        role: 'assistant',
      } }] });
    },
    model: 'vision-test',
  });

  const output = await adapter.recognize({
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    mimeType: 'image/jpeg',
  });

  assert.deepEqual(output, { candidates: [{ confidence: 0.8, name: 'tomato' }] });
  assert.equal(seenRequest?.headers.get('authorization'), 'Bearer server-secret');
  assert.deepEqual(await seenRequest?.json(), {
    max_completion_tokens: 1_200,
    messages: [
      {
        content: 'Identify visible food ingredients and pantry products. Return generic ingredient names, not brands. Include partially visible items only when reasonably identifiable. Do not include containers, appliances, shelves, or other non-food objects.',
        role: 'system',
      },
      {
        content: [
          {
            text: 'List every distinct visible food ingredient. Use short English generic names and confidence from 0 to 1. Return only JSON shaped exactly like {"candidates":[{"name":"tomato","confidence":0.9}]}. Return {"candidates":[]} when no food is identifiable.',
            type: 'text',
          },
          {
            image_url: {
              detail: 'high',
              url: 'data:image/jpeg;base64,/9j/2Q==',
            },
            type: 'image_url',
          },
        ],
        role: 'user',
      },
    ],
    model: 'vision-test',
    response_format: { type: 'json_object' },
    temperature: 0,
  });
});

testCase('vision adapter reuses the recipe Groq key with supported endpoint and model defaults', async () => {
  const denoEnvironment = (globalThis as typeof globalThis & {
    Deno?: { env?: { delete(name: string): void; get(name: string): string | undefined; set(name: string, value: string): void } };
  }).Deno?.env;
  const environment = denoEnvironment ?? {
    delete: (name: string) => { delete process.env[name]; },
    get: (name: string) => process.env[name],
    set: (name: string, value: string) => { process.env[name] = value; },
  };
  const names = [
    'VISION_AI_API_KEY', 'VISION_AI_API_URL', 'VISION_AI_MODEL', 'RECIPE_AI_API_KEY',
  ];
  const saved = new Map(names.map((name) => [name, environment.get(name)]));
  const originalFetch = globalThis.fetch;
  let seenRequest: Request | undefined;
  try {
    environment.delete('VISION_AI_API_KEY');
    environment.delete('VISION_AI_API_URL');
    environment.delete('VISION_AI_MODEL');
    environment.set('RECIPE_AI_API_KEY', 'shared-groq-secret');
    globalThis.fetch = async (input, init) => {
      seenRequest = new Request(input, init);
      return Response.json({ choices: [{ message: {
        content: '{"candidates":[]}', role: 'assistant',
      } }] });
    };

    await createVisionAiProviderFromEnvironment().recognize({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      mimeType: 'image/jpeg',
    });

    assert.equal(seenRequest?.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(seenRequest?.headers.get('authorization'), 'Bearer shared-groq-secret');
    assert.equal((await seenRequest?.json() as { model: string }).model, 'qwen/qwen3.6-27b');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of saved) {
      if (value === undefined) environment.delete(name);
      else environment.set(name, value);
    }
  }
});

testCase('vision adapter bounds successful provider responses and cancels overflow', async () => {
  let aborted = false;
  let cancelled = false;
  const adapter = new VisionAiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://vision.invalid/recognize',
    fetcher: (async (_input, init) => {
      init?.signal?.addEventListener('abort', () => { aborted = true; }, { once: true });
      return new Response(new ReadableStream<Uint8Array>({
        cancel() { cancelled = true; },
        pull(controller) { controller.enqueue(new Uint8Array(64)); },
      }));
    }) as typeof fetch,
    maxResponseBytes: 32,
  });

  await assert.rejects(
    () => adapter.recognize({ bytes: JPEG_BYTES, mimeType: 'image/jpeg' }),
    (error: unknown) => error instanceof VisionProviderError && error.code === 'INVALID_OUTPUT',
  );
  assert.equal(aborted, true);
  assert.equal(cancelled, true);
});

testCase('vision adapter aborts provider requests at the configured deadline', async () => {
  let aborted = false;
  const adapter = new VisionAiProvider({
    apiKey: 'server-secret',
    endpoint: 'https://vision.invalid/recognize',
    fetcher: ((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    })) as typeof fetch,
    timeoutMs: 5,
  });

  await assert.rejects(
    () => adapter.recognize({ bytes: JPEG_BYTES, mimeType: 'image/jpeg' }),
    (error: unknown) => error instanceof VisionProviderError && error.code === 'UNAVAILABLE',
  );
  assert.equal(aborted, true);
});
