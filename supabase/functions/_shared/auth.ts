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

export async function authenticateRequest(request: Request): Promise<AuthenticatedRequest | null> {
  const authorization = request.headers.get('authorization');
  const match = authorization?.match(/^Bearer\s+(\S+)$/iu);
  if (!match?.[1]) return null;

  try {
    const token = match[1];
    const client = createClient(
      requiredEnvironmentValue('SUPABASE_URL'),
      requiredEnvironmentValue('SUPABASE_ANON_KEY'),
      {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      },
    );
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return null;
    return { client, userId: data.user.id };
  } catch {
    return null;
  }
}
