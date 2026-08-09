export interface ResetFixtureAccountOptions {
  email: string;
  fetcher?: typeof fetch;
  password: string;
  serviceRoleKey: string;
  supabaseUrl: string;
}

function required(value: string, name: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${name} is required`);
  return normalized;
}

function localSupabaseUrl(value: string): string {
  const normalized = required(value, 'E2E_SUPABASE_URL').replace(/\/+$/u, '');
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error('E2E_SUPABASE_URL must be a local loopback URL');
  }
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  ) {
    throw new Error('E2E_SUPABASE_URL must be a local loopback URL');
  }
  return normalized;
}

async function successfulJson(response: Response, operation: string): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${operation} failed with HTTP ${response.status}`);
  }
  return await response.json();
}

/** Deletes and recreates only the named account in the local Supabase stack. */
export async function resetFixtureAccount(options: ResetFixtureAccountOptions): Promise<string> {
  const email = required(options.email, 'E2E_EMAIL');
  const password = required(options.password, 'E2E_PASSWORD');
  const serviceRoleKey = required(options.serviceRoleKey, 'E2E_SERVICE_ROLE_KEY');
  const supabaseUrl = localSupabaseUrl(options.supabaseUrl);
  const fetcher = options.fetcher ?? fetch;
  const headers = {
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    'content-type': 'application/json',
  };

  const usersResponse = await fetcher(
    `${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`,
    { headers, method: 'GET' },
  );
  const usersPayload = await successfulJson(usersResponse, 'List fixture users');
  const users = typeof usersPayload === 'object' && usersPayload !== null &&
      'users' in usersPayload && Array.isArray(usersPayload.users)
    ? usersPayload.users
    : null;
  if (!users) throw new Error('List fixture users returned an invalid response');

  const normalizedEmail = email.toLocaleLowerCase('en-US');
  for (const user of users) {
    if (typeof user !== 'object' || user === null) continue;
    const candidate = user as { email?: unknown; id?: unknown };
    if (
      typeof candidate.email !== 'string' ||
      candidate.email.toLocaleLowerCase('en-US') !== normalizedEmail ||
      typeof candidate.id !== 'string' ||
      !candidate.id
    ) continue;

    const deleteResponse = await fetcher(
      `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(candidate.id)}`,
      { headers, method: 'DELETE' },
    );
    if (!deleteResponse.ok) {
      await deleteResponse.body?.cancel().catch(() => undefined);
      throw new Error(`Delete fixture user failed with HTTP ${deleteResponse.status}`);
    }
  }

  const createResponse = await fetcher(`${supabaseUrl}/auth/v1/admin/users`, {
    body: JSON.stringify({ email, email_confirm: true, password }),
    headers,
    method: 'POST',
  });
  const created = await successfulJson(createResponse, 'Create fixture user');
  const userId = typeof created === 'object' && created !== null && 'id' in created
    ? created.id
    : null;
  if (typeof userId !== 'string' || !userId) {
    throw new Error('Create fixture user returned an invalid response');
  }
  return userId;
}

interface ProvisionRuntime {
  env: { get(name: string): string | undefined };
}

const runtime = (globalThis as typeof globalThis & { Deno?: ProvisionRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && runtime) {
  const userId = await resetFixtureAccount({
    email: runtime.env.get('E2E_EMAIL') ?? '',
    password: runtime.env.get('E2E_PASSWORD') ?? '',
    serviceRoleKey: runtime.env.get('E2E_SERVICE_ROLE_KEY') ?? '',
    supabaseUrl: runtime.env.get('E2E_SUPABASE_URL') ?? '',
  });
  console.log(`Reset local native-photo fixture account ${userId}`);
}
