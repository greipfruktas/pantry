export const FIXTURE_ANDROID_APP_ID = 'com.pantryrecipe.fixture';

export interface NativePhotoEnvironment {
  appId: string;
  appSupabaseUrlAndroid: string;
  deviceId: string;
  email: string;
  platform: string;
  providerEdgeUrl: string;
  providerPort: string;
}

export interface AdbCommandResult {
  exitCode: number;
  stderr: string;
  stdout: string;
}

export type AdbCommandRunner = (
  arguments_: readonly string[],
) => Promise<AdbCommandResult>;

function safeUrl(value: string, expectedOrigin: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === expectedOrigin &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === '' &&
      url.username === '' &&
      url.password === '';
  } catch {
    return false;
  }
}

export function validateNativePhotoEnvironment(
  environment: NativePhotoEnvironment,
): NativePhotoEnvironment {
  if (environment.appId !== FIXTURE_ANDROID_APP_ID) {
    throw new Error(`APP_ID must be the dedicated fixture ID ${FIXTURE_ANDROID_APP_ID}`);
  }
  if (environment.platform !== 'android') {
    throw new Error('The native photo fixture harness supports Android emulators only');
  }
  if (!/^emulator-[0-9]+$/u.test(environment.deviceId)) {
    throw new Error('E2E_ANDROID_DEVICE must explicitly name an Android emulator');
  }
  if (!safeUrl(environment.appSupabaseUrlAndroid, 'http://10.0.2.2:54321')) {
    throw new Error('The Android app Supabase URL must be the emulator-local backend');
  }
  if (!/^[^@\s]+@example\.test$/u.test(environment.email)) {
    throw new Error('E2E_EMAIL must be a reserved fixture account under example.test');
  }
  if (!/^[0-9]+$/u.test(environment.providerPort)) {
    throw new Error('E2E_PROVIDER_PORT must be numeric');
  }
  if (!safeUrl(
    environment.providerEdgeUrl,
    `http://host.docker.internal:${environment.providerPort}`,
  )) {
    throw new Error('The Edge provider URL must target the local host fixture');
  }
  return environment;
}

export async function verifyAndroidEmulator(
  deviceId: string,
  runAdb: AdbCommandRunner,
): Promise<string> {
  if (!/^emulator-[0-9]+$/u.test(deviceId)) {
    throw new Error('The selected Android device must be an emulator, never a physical device');
  }
  const state = await runAdb(['-s', deviceId, 'get-state']);
  if (state.exitCode !== 0 || state.stdout.trim() !== 'device') {
    throw new Error(`Android emulator ${deviceId} is not online: ${state.stderr.trim()}`);
  }
  const qemu = await runAdb(['-s', deviceId, 'shell', 'getprop', 'ro.kernel.qemu']);
  if (qemu.exitCode !== 0 || qemu.stdout.trim() !== '1') {
    throw new Error(`Selected Android target ${deviceId} did not report qemu=1`);
  }
  return deviceId;
}

interface DenoCommandOutput {
  code: number;
  stderr: Uint8Array;
  stdout: Uint8Array;
}

interface DenoRuntime {
  Command: new (
    command: string,
    options: { args: readonly string[]; stderr: 'piped'; stdout: 'piped' },
  ) => { output: () => Promise<DenoCommandOutput> };
  env: { get: (name: string) => string | undefined };
  exit: (code: number) => never;
  mainModule: string;
}

const deno = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;

function requiredEnvironment(name: string): string {
  const value = deno?.env.get(name);
  if (!value) throw new Error(`Missing required native photo E2E variable: ${name}`);
  return value;
}

async function runAdb(arguments_: readonly string[]): Promise<AdbCommandResult> {
  if (!deno) throw new Error('Deno runtime is unavailable');
  const output = await new deno.Command('adb', {
    args: arguments_,
    stderr: 'piped',
    stdout: 'piped',
  }).output();
  const decoder = new TextDecoder();
  return {
    exitCode: output.code,
    stderr: decoder.decode(output.stderr),
    stdout: decoder.decode(output.stdout),
  };
}

if (deno?.mainModule === import.meta.url) {
  try {
    const environment = validateNativePhotoEnvironment({
      appId: requiredEnvironment('APP_ID'),
      appSupabaseUrlAndroid: requiredEnvironment('E2E_APP_SUPABASE_URL_ANDROID'),
      deviceId: requiredEnvironment('E2E_ANDROID_DEVICE'),
      email: requiredEnvironment('E2E_EMAIL'),
      platform: requiredEnvironment('E2E_PLATFORM'),
      providerEdgeUrl: requiredEnvironment('E2E_PROVIDER_EDGE_URL'),
      providerPort: requiredEnvironment('E2E_PROVIDER_PORT'),
    });
    await verifyAndroidEmulator(environment.deviceId, runAdb);
    console.log(`Verified Android fixture emulator: ${environment.deviceId}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    deno.exit(1);
  }
}
