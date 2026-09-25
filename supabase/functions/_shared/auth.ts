import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedRequest {
  client: SupabaseClient;
  userId: string;
}

interface EnvironmentReader {
  get(name: string): string | undefined;
}

function environment(): EnvironmentReader | undefined {
  return (globalThis as typeof globalThis & { Deno?: { env?: EnvironmentReader } }).Deno?.env;
}

function requiredEnvironmentValue(name: string): string {
  const value = environment()?.get(name) ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function createUserClient(token: string, fetcher?: typeof fetch): SupabaseClient {
  return createClient(
    requiredEnvironmentValue('SUPABASE_URL'),
    requiredEnvironmentValue('SUPABASE_ANON_KEY'),
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: fetcher,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  );
}

function deadlineFetch(signal: AbortSignal): typeof fetch {
  return (input, init) => fetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
  });
}

export async function authenticateRequest(
  request: Request,
  signal?: AbortSignal,
): Promise<AuthenticatedRequest | null> {
  const authorization = request.headers.get('authorization');
  const match = authorization?.match(/^Bearer\s+(\S+)$/iu);
  if (!match?.[1]) return null;

  try {
    const token = match[1];
    const authenticationClient = createUserClient(token, signal ? deadlineFetch(signal) : undefined);
    const { data, error } = await authenticationClient.auth.getUser(token);
    if (error || !data.user) return null;
    return { client: createUserClient(token), userId: data.user.id };
  } catch {
    return null;
  }
}
