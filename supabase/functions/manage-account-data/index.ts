import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { authenticateRequest } from '../_shared/auth.ts';
import { listStorageObjectsRecursively } from '../_shared/list-storage.ts';
import { readBoundedBody } from '../_shared/read-body.ts';

const MAX_REQUEST_BYTES = 1_024;
const DEFAULT_BODY_TIMEOUT_MS = 5_000;
const PAGE_SIZE = 1_000;

const AccountActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('delete-scans') }).strict(),
  z.object({ action: z.literal('delete-account'), confirmation: z.literal('DELETE') }).strict(),
]);

const corsHeaders = {
  'access-control-allow-headers': 'authorization, content-type, x-client-info, apikey',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-origin': '*',
};

export interface AccountDataRepository {
  beginAccountDeletion(userId: string): Promise<void>;
  deleteAccount(userId: string): Promise<void>;
  deleteScans(userId: string): Promise<{ deletedObjects: number; deletedRecords: number }>;
}

export interface ManageAccountDataDependencies {
  authenticate(request: Request): Promise<{ userId: string } | null>;
  bodyTimeoutMs?: number;
  createRepository(): AccountDataRepository;
}

function jsonResponse(body: unknown, status: number): Response {
  return Response.json(body, {
    headers: { ...corsHeaders, 'cache-control': 'no-store', 'content-type': 'application/json' },
    status,
  });
}

async function parseAction(request: Request, timeoutMs: number) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = await readBoundedBody(
      request.body,
      request.headers.get('content-length'),
      MAX_REQUEST_BYTES,
      controller.signal,
    );
    return AccountActionSchema.safeParse(JSON.parse(body));
  } catch {
    return { success: false } as const;
  } finally {
    clearTimeout(deadline);
  }
}

export function createManageAccountDataHandler(dependencies: ManageAccountDataDependencies) {
  return async function handleManageAccountData(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders, status: 204 });
    if (request.method !== 'POST') {
      return jsonResponse({ error: { code: 'METHOD_NOT_ALLOWED' } }, 405);
    }

    const authenticated = await dependencies.authenticate(request).catch(() => null);
    if (!authenticated) return jsonResponse({ error: { code: 'AUTH_REQUIRED' } }, 401);
    const parsed = await parseAction(request, dependencies.bodyTimeoutMs ?? DEFAULT_BODY_TIMEOUT_MS);
    if (!parsed.success) return jsonResponse({ error: { code: 'INVALID_INPUT' } }, 400);

    try {
      const repository = dependencies.createRepository();
      if (parsed.data.action === 'delete-account') {
        await repository.beginAccountDeletion(authenticated.userId);
      }
      const scanResult = await repository.deleteScans(authenticated.userId);
      if (parsed.data.action === 'delete-account') {
        // Writes are tombstoned before both passes. This final pass catches objects that
        // committed while the first recursive snapshot was being deleted.
        await repository.deleteScans(authenticated.userId);
        await repository.deleteAccount(authenticated.userId);
      }
      return jsonResponse(scanResult, 200);
    } catch {
      return jsonResponse({ error: { code: 'DELETE_FAILED' } }, 503);
    }
  };
}

interface ScanRow {
  id: string;
  storage_path: string;
}

export interface OwnedScanDeletionStore {
  listOwnedObjects(userId: string): Promise<string[]>;
  listOwnedScans(userId: string): Promise<ScanRow[]>;
  removeOwnedObject(path: string): Promise<void>;
  removeOwnedRecords(userId: string): Promise<void>;
}

export async function deleteOwnedScans(
  store: OwnedScanDeletionStore,
  userId: string,
): Promise<{ deletedObjects: number; deletedRecords: number }> {
  const [scans, ownedObjects] = await Promise.all([
    store.listOwnedScans(userId),
    store.listOwnedObjects(userId),
  ]);
  const ownerPrefix = `${userId}/`;
  if (scans.some((scan) => !scan.storage_path.startsWith(ownerPrefix))) {
    throw new Error('SCAN_OWNER_MISMATCH');
  }
  const existingObjects = new Set(ownedObjects);
  const paths = new Set([...ownedObjects, ...scans.map((scan) => scan.storage_path)]);
  for (const path of paths) await store.removeOwnedObject(path);
  await store.removeOwnedRecords(userId);
  return { deletedObjects: existingObjects.size, deletedRecords: scans.length };
}

export class SupabaseAccountDataRepository implements AccountDataRepository {
  constructor(private readonly client: SupabaseClient) {}

  async listOwnedScans(userId: string): Promise<ScanRow[]> {
    const rows: ScanRow[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await this.client.from('photo_scans')
        .select('id, storage_path')
        .eq('user_id', userId)
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw new Error('SCAN_LIST_FAILED');
      const page = (data ?? []) as ScanRow[];
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  }

  async listOwnedObjects(userId: string): Promise<string[]> {
    const bucket = this.client.storage.from('food-scans');
    const objects = await listStorageObjectsRecursively(async (prefix, offset, limit) => {
      const { data, error } = await bucket.list(prefix, {
        limit,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      return { data: data ?? [], error };
    }, userId, PAGE_SIZE);
    return objects.map((object) => object.path);
  }

  async beginAccountDeletion(userId: string): Promise<void> {
    const { error } = await this.client.from('account_deletions').upsert(
      { user_id: userId },
      { onConflict: 'user_id' },
    );
    if (error) throw new Error('ACCOUNT_DELETION_BLOCK_FAILED');
    const { error: quiescenceError } = await this.client.rpc('await_account_upload_quiescence');
    if (quiescenceError) throw new Error('ACCOUNT_DELETION_BLOCK_FAILED');
  }

  async deleteScans(userId: string): Promise<{ deletedObjects: number; deletedRecords: number }> {
    return await deleteOwnedScans(this, userId);
  }

  async removeOwnedObject(path: string): Promise<void> {
    const { error } = await this.client.storage.from('food-scans').remove([path]);
    if (error) throw new Error('STORAGE_DELETE_FAILED');
  }

  async removeOwnedRecords(userId: string): Promise<void> {
    const { error } = await this.client.from('photo_scans').delete().eq('user_id', userId);
    if (error) throw new Error('SCAN_DELETE_FAILED');
  }

  async deleteAccount(userId: string): Promise<void> {
    const { error } = await this.client.auth.admin.deleteUser(userId, false);
    if (error) throw new Error('ACCOUNT_DELETE_FAILED');
  }
}

interface EnvironmentReader {
  get(name: string): string | undefined;
}

function environmentValue(name: string): string | undefined {
  const deno = (globalThis as typeof globalThis & { Deno?: { env?: EnvironmentReader } }).Deno;
  return deno?.env?.get(name) ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
}

function productionRepository(): AccountDataRepository {
  const url = environmentValue('SUPABASE_URL');
  const serviceRoleKey = environmentValue('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) throw new Error('Missing account deletion configuration');
  return new SupabaseAccountDataRepository(createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  }));
}

interface DenoRuntime {
  serve(handler: (request: Request) => Promise<Response>): void;
}

const runtime = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && runtime) {
  runtime.serve(createManageAccountDataHandler({
    authenticate: async (request) => {
      const authenticated = await authenticateRequest(request);
      return authenticated ? { userId: authenticated.userId } : null;
    },
    createRepository: productionRepository,
  }));
}
