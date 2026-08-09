import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { resolveAndroidApplicationId } from '../../../app.config';
import { requestFixture } from '../../../src/domain/test-fixtures';
import { RecipeAiProvider } from '../../../supabase/functions/_shared/providers/recipe-ai';
import { VisionAiProvider } from '../../../supabase/functions/_shared/providers/vision-ai';
import { validateProviderRecipeOutput } from '../../../supabase/functions/_shared/validate-recipe';
import { createFixtureProviderHandler } from './fixture-provider';
import {
  FIXTURE_ANDROID_APP_ID,
  validateNativePhotoEnvironment,
  verifyAndroidEmulator,
} from './preflight';
import { resetFixtureAccount } from './provision-account';

const FIXTURE_KEY = 'native-photo-fixture-key';
const PROJECT_ROOT = resolve(import.meta.dirname, '../../..');
const SAFE_PREFLIGHT_ENVIRONMENT = {
  appId: 'com.pantryrecipe.fixture',
  appSupabaseUrlAndroid: 'http://10.0.2.2:54321',
  deviceId: 'emulator-5554',
  email: 'native-photo@example.test',
  platform: 'android',
  providerEdgeUrl: 'http://host.docker.internal:54329',
  providerPort: '54329',
};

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
  it('accepts only the dedicated fixture identity and emulator-local Android backend', () => {
    expect(validateNativePhotoEnvironment(SAFE_PREFLIGHT_ENVIRONMENT)).toEqual(
      SAFE_PREFLIGHT_ENVIRONMENT,
    );
    for (const unsafeEnvironment of [
      { ...SAFE_PREFLIGHT_ENVIRONMENT, appId: 'com.pantryrecipe.app' },
      { ...SAFE_PREFLIGHT_ENVIRONMENT, appSupabaseUrlAndroid: 'https://project.supabase.co' },
      { ...SAFE_PREFLIGHT_ENVIRONMENT, appSupabaseUrlAndroid: 'http://127.0.0.1:54321' },
      { ...SAFE_PREFLIGHT_ENVIRONMENT, email: 'owner@example.com' },
      { ...SAFE_PREFLIGHT_ENVIRONMENT, platform: 'ios' },
    ]) {
      expect(() => validateNativePhotoEnvironment(unsafeEnvironment)).toThrow();
    }
  });

  it('selects an online Android emulator and rejects physical devices', async () => {
    const commands: string[][] = [];
    const emulatorRunner = vi.fn(async (arguments_: readonly string[]) => {
      commands.push([...arguments_]);
      return {
        exitCode: 0,
        stderr: '',
        stdout: arguments_.at(-1) === 'get-state' ? 'device\n' : '1\n',
      };
    });

    await expect(verifyAndroidEmulator('emulator-5554', emulatorRunner)).resolves.toBe(
      'emulator-5554',
    );
    expect(commands).toEqual([
      ['-s', 'emulator-5554', 'get-state'],
      ['-s', 'emulator-5554', 'shell', 'getprop', 'ro.kernel.qemu'],
    ]);

    const physicalRunner = vi.fn();
    await expect(verifyAndroidEmulator('R58M1234ABC', physicalRunner)).rejects.toThrow(
      'emulator',
    );
    expect(physicalRunner).not.toHaveBeenCalled();

    const nonQemuRunner = vi.fn(async (arguments_: readonly string[]) => ({
      exitCode: 0,
      stderr: '',
      stdout: arguments_.at(-1) === 'get-state' ? 'device\n' : '0\n',
    }));
    await expect(verifyAndroidEmulator('emulator-5556', nonQemuRunner)).rejects.toThrow(
      'qemu',
    );
  });

  it('defines one documented fixture-only command, selected device, and safe reset order', () => {
    const packageJson = JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'package.json'), 'utf8'));
    const appJson = JSON.parse(readFileSync(resolve(PROJECT_ROOT, 'app.json'), 'utf8'));
    const scriptPath = resolve(PROJECT_ROOT, 'scripts/test-native-photo-e2e.sh');
    const script = readFileSync(scriptPath, 'utf8');
    const example = readFileSync(
      resolve(PROJECT_ROOT, 'tests/e2e/native-photo.env.example'),
      'utf8',
    );
    const documentation = readFileSync(resolve(PROJECT_ROOT, 'tests/e2e/README.md'), 'utf8');
    const flow = readFileSync(resolve(PROJECT_ROOT, 'tests/e2e/mobile-photo.yaml'), 'utf8');
    const manualFlow = readFileSync(resolve(PROJECT_ROOT, 'tests/e2e/manual-mobile.yaml'), 'utf8');

    expect(packageJson.scripts['e2e:native-photo']).toBe('bash scripts/test-native-photo-e2e.sh');
    expect(statSync(scriptPath).mode & 0o111).not.toBe(0);
    expect(appJson.expo.ios.bundleIdentifier).toBe('com.pantryrecipe.app');
    expect(appJson.expo.android.package).toBe('com.pantryrecipe.app');
    expect(appJson.expo.android.blockedPermissions).toEqual([
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ]);
    expect(FIXTURE_ANDROID_APP_ID).toBe('com.pantryrecipe.fixture');
    expect(resolveAndroidApplicationId({})).toBe('com.pantryrecipe.app');
    expect(resolveAndroidApplicationId({ E2E_NATIVE_PHOTO_BUILD: '1' })).toBe(
      FIXTURE_ANDROID_APP_ID,
    );
    expect(() => resolveAndroidApplicationId({
      E2E_NATIVE_PHOTO_BUILD: '1',
      NODE_ENV: 'production',
    })).toThrow('forbidden in production');
    expect(example).toContain('APP_ID=com.pantryrecipe.fixture');
    expect(example).toContain('E2E_ANDROID_DEVICE=emulator-5554');
    expect(example).toContain('E2E_PLATFORM=android');
    expect(script).toMatch(/supabase db reset/u);
    expect(script).toContain('fixture-provider.ts');
    expect(script).toContain('provision-account.ts');
    expect(script).toContain('preflight.ts');
    expect(script.indexOf('preflight.ts')).toBeLessThan(script.indexOf('supabase db reset'));
    expect(script).toContain('expo "run:${E2E_PLATFORM}" --device "$E2E_ANDROID_DEVICE"');
    expect(script).toContain('--app-id "$APP_ID"');
    expect(script).toContain(
      'maestro --device "$E2E_ANDROID_DEVICE" test tests/e2e/manual-mobile.yaml tests/e2e/mobile-photo.yaml',
    );
    expect(documentation).toContain('npm run e2e:native-photo');
    expect(documentation).toContain('E2E_ANDROID_DEVICE');
    expect(documentation).toContain('iOS Simulator cannot launch');
    expect(flow).toContain('- assertVisible: "Tomato"');
    expect(flow).toContain('- assertVisible: "Basil"');
    expect(flow).toContain('- assertVisible: "96% confidence"');
    expect(flow).toContain('- assertVisible: "91% confidence"');
    expect(flow).toContain('clearState: true');
    expect(flow).not.toContain('Add Tomato to recognized ingredients');
    expect(flow).not.toContain('Add Basil to recognized ingredients');
    expect(manualFlow).toContain('- assertVisible: "What can we cook?"');
    expect(manualFlow).toContain('- assertVisible: "Recipe suggestions"');
    expect(manualFlow).toContain('- assertVisible: "Recipes"');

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
