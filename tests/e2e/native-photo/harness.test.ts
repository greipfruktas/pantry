import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { requestFixture } from '../../../src/domain/test-fixtures';
import { RecipeAiProvider } from '../../../supabase/functions/_shared/providers/recipe-ai';
import { VisionAiProvider } from '../../../supabase/functions/_shared/providers/vision-ai';
import { validateProviderRecipeOutput } from '../../../supabase/functions/_shared/validate-recipe';
import { createFixtureProviderHandler } from './fixture-provider';
import { resetFixtureAccount } from './provision-account';

const FIXTURE_KEY = 'native-photo-fixture-key';
const PROJECT_ROOT = resolve(import.meta.dirname, '../../..');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx)$/u.test(entry.name) ? [path] : [];
  });
}

function fixtureFetch(handler: (request: Request) => Promise<Response>): typeof fetch {
  return (async (input, init) => await handler(new Request(input, init))) as typeof fetch;
}

describe('native photo fixture providers', () => {
  it('serves deterministic recognition through the production vision adapter contract', async () => {
    const handler = createFixtureProviderHandler(FIXTURE_KEY);
    const adapter = new VisionAiProvider({
      apiKey: FIXTURE_KEY,
      endpoint: 'http://fixture.invalid/vision',
      fetcher: fixtureFetch(handler),
      model: 'fixture-vision',
    });

    const first = await adapter.recognize({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      mimeType: 'image/jpeg',
    });
    const second = await adapter.recognize({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mimeType: 'image/png',
    });

    expect(first).toEqual({ candidates: [
      { confidence: 0.96, name: 'Tomato' },
      { confidence: 0.91, name: 'Basil' },
    ] });
    expect(second).toEqual(first);
  });

  it('serves three deterministic valid recipes through the production recipe adapter contract', async () => {
    const request = requestFixture({
      available: ['Tomato', 'Basil'],
      requestedServings: 1,
    });
    const handler = createFixtureProviderHandler(FIXTURE_KEY);
    const adapter = new RecipeAiProvider({
      apiKey: FIXTURE_KEY,
      endpoint: 'http://fixture.invalid/recipes',
      fetcher: fixtureFetch(handler),
      model: 'fixture-recipes',
    });

    const output = await adapter.generate({
      allergens: request.allergens,
      allowOptional: request.allowOptional,
      available: request.available,
      candidateCount: 3,
      dietaryPreferenceIds: [],
      dietaryOverrideIds: [],
      requestedServings: request.requestedServings,
    });
    const recipes = validateProviderRecipeOutput(output, request);

    expect(recipes).toHaveLength(3);
    expect(recipes.map(({ title }) => title)).toEqual([
      'Fixture Tomato and Basil Bowl 1',
      'Fixture Tomato and Basil Bowl 2',
      'Fixture Tomato and Basil Bowl 3',
    ]);
  });

  it('rejects requests without the local fixture credential', async () => {
    const response = await createFixtureProviderHandler(FIXTURE_KEY)(new Request(
      'http://fixture.invalid/vision',
      { method: 'POST' },
    ));

    expect(response.status).toBe(401);
  });
});

describe('native photo account reset', () => {
  it('refuses to mutate a non-loopback Supabase project', async () => {
    const fetcher = vi.fn() as typeof fetch;

    await expect(resetFixtureAccount({
      email: 'photo@example.test',
      fetcher,
      password: 'Fixture-password-123!',
      serviceRoleKey: 'service-role',
      supabaseUrl: 'https://project.supabase.co',
    })).rejects.toThrow('local loopback');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('deletes an existing local account before creating a confirmed replacement', async () => {
    const requests: Request[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request);
      if (request.method === 'GET') {
        return Response.json({ users: [
          { email: 'photo@example.test', id: 'old-user' },
          { email: 'someone@example.test', id: 'other-user' },
        ] });
      }
      if (request.method === 'DELETE') return Response.json({});
      return Response.json({ email: 'photo@example.test', id: 'new-user' }, { status: 201 });
    }) as typeof fetch;

    const userId = await resetFixtureAccount({
      email: 'photo@example.test',
      fetcher,
      password: 'Fixture-password-123!',
      serviceRoleKey: 'local-service-role',
      supabaseUrl: 'http://127.0.0.1:54321',
    });

    assert.equal(userId, 'new-user');
    expect(requests.map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'GET', url: 'http://127.0.0.1:54321/auth/v1/admin/users?page=1&per_page=1000' },
      { method: 'DELETE', url: 'http://127.0.0.1:54321/auth/v1/admin/users/old-user' },
      { method: 'POST', url: 'http://127.0.0.1:54321/auth/v1/admin/users' },
    ]);
    expect(await requests[2].json()).toEqual({
      email: 'photo@example.test',
      email_confirm: true,
      password: 'Fixture-password-123!',
    });
    expect(requests.every((request) => (
      request.headers.get('authorization') === 'Bearer local-service-role' &&
      request.headers.get('apikey') === 'local-service-role'
    ))).toBe(true);
  });
});

describe('native photo executable harness', () => {
  it('defines one documented fixture-only command, stable app identity, and local state reset', () => {
    const packageJson = JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'package.json'), 'utf8'));
    const appJson = JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'app.json'), 'utf8'));
    const scriptPath = resolve(PROJECT_ROOT, 'scripts/test-native-photo-e2e.sh');
    const script = readFileSync(scriptPath, 'utf8');
    const example = readFileSync(
      resolve(PROJECT_ROOT, 'tests/e2e/native-photo.env.example'),
      'utf8',
    );
    const documentation = readFileSync(resolve(PROJECT_ROOT, 'tests/e2e/README.md'), 'utf8');

    expect(packageJson.scripts['e2e:native-photo']).toBe('bash scripts/test-native-photo-e2e.sh');
    expect(statSync(scriptPath).mode & 0o111).not.toBe(0);
    expect(appJson.expo.ios.bundleIdentifier).toBe('com.pantryrecipe.app');
    expect(appJson.expo.android.package).toBe('com.pantryrecipe.app');
    expect(appJson.expo.android.blockedPermissions).toEqual([
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ]);
    expect(example).toContain('APP_ID=com.pantryrecipe.app');
    expect(example).toContain('E2E_PLATFORM=android');
    expect(script).toMatch(/supabase db reset/u);
    expect(script).toContain('fixture-provider.ts');
    expect(script).toContain('provision-account.ts');
    expect(script).toContain('expo "run:${E2E_PLATFORM}"');
    expect(script).toContain('maestro test tests/e2e/mobile-photo.yaml');
    expect(documentation).toContain('npm run e2e:native-photo');
    expect(documentation).toContain('iOS Simulator cannot launch the camera');

    const productionSources = [
      ...sourceFiles(resolve(PROJECT_ROOT, 'app')),
      ...sourceFiles(resolve(PROJECT_ROOT, 'src')),
      ...sourceFiles(resolve(PROJECT_ROOT, 'supabase/functions')),
    ];
    expect(productionSources.every((path) => (
      !readFileSync(path, 'utf8').includes('E2E_FIXTURE_PROVIDER')
    ))).toBe(true);
  });
});
