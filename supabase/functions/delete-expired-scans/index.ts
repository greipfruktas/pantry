import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// The one-hour safety margin lets an hourly scheduler uphold the public 24-hour maximum.
const DEFAULT_RETENTION_MS = 23 * 60 * 60 * 1_000;
const DEFAULT_CLEANUP_TIMEOUT_MS = 50_000;
const PAGE_SIZE = 1_000;
const DELETE_BATCH_SIZE = 100;

interface EnvironmentReader {
  get(name: string): string | undefined;
}

export interface PhotoScanCleanupRecord {
  createdAt: string;
  id: string;
  storagePath: string;
}

export interface StoredScanObject {
  createdAt: string | null;
  path: string;
}

export interface ScanCleanupRepository {
  listScans(): Promise<PhotoScanCleanupRecord[]>;
  visitStorageObjects(visitor: (object: StoredScanObject) => Promise<void>): Promise<void>;
  removeScanRecord(id: string): Promise<void>;
  removeStorageObject(path: string): Promise<void>;
}

export interface DeleteExpiredScansDependencies {
  authorize(request: Request): boolean | Promise<boolean>;
  createRepository(): ScanCleanupRepository;
  now?: () => Date;
  retentionMs?: number;
  cleanupTimeoutMs?: number;
}

function timestampBefore(value: string | null | undefined, cutoff: Date): boolean {
  const timestamp = Date.parse(value ?? '');
  return Number.isFinite(timestamp) && timestamp < cutoff.getTime();
}

export async function cleanupExpiredScans(
  repository: ScanCleanupRepository,
  cutoff: Date,
): Promise<{ deletedObjects: number; deletedRecords: number }> {
  const scans = await repository.listScans();
  const expiredScans = scans.filter((scan) => timestampBefore(scan.createdAt, cutoff));
  const referencedPaths = new Set(scans.map((scan) => scan.storagePath));
  const expiredScanPaths = new Set(expiredScans.map((scan) => scan.storagePath));
  const currentScanPaths = new Set(
    scans.filter((scan) => !timestampBefore(scan.createdAt, cutoff)).map((scan) => scan.storagePath),
  );
  let deletedObjects = 0;
  let deletionFailed = false;
  const failedPaths = new Set<string>();
  let pendingPaths: string[] = [];
  const flushPaths = async () => {
    const batch = pendingPaths;
    pendingPaths = [];
    const results = await Promise.allSettled(batch.map((path) => repository.removeStorageObject(path)));
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') deletedObjects += 1;
      else {
        deletionFailed = true;
        failedPaths.add(batch[index]);
      }
    });
  };
  await repository.visitStorageObjects(async (object) => {
    if (
      (expiredScanPaths.has(object.path) && !currentScanPaths.has(object.path)) ||
      (!referencedPaths.has(object.path) && timestampBefore(object.createdAt, cutoff))
    ) {
      pendingPaths.push(object.path);
      if (pendingPaths.length >= DELETE_BATCH_SIZE) await flushPaths();
    }
  });
  if (pendingPaths.length > 0) await flushPaths();
  let deletedRecords = 0;
  const removableScans = expiredScans.filter((scan) => !failedPaths.has(scan.storagePath));
  for (let index = 0; index < removableScans.length; index += DELETE_BATCH_SIZE) {
    const results = await Promise.allSettled(removableScans.slice(index, index + DELETE_BATCH_SIZE).map((scan) => (
      repository.removeScanRecord(scan.id)
    )));
    for (const result of results) {
      if (result.status === 'fulfilled') deletedRecords += 1;
      else deletionFailed = true;
    }
  }

  if (deletionFailed) throw new Error('CLEANUP_PARTIAL_FAILURE');

  return {
    deletedObjects,
    deletedRecords,
  };
}

function response(body: unknown, status: number): Response {
  return Response.json(body, {
    headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
    status,
  });
}

async function withCleanupDeadline<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('CLEANUP_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export function createDeleteExpiredScansHandler(dependencies: DeleteExpiredScansDependencies) {
  return async function handleDeleteExpiredScans(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return response({ error: { code: 'METHOD_NOT_ALLOWED' } }, 405);
    }
    if (!await dependencies.authorize(request)) {
      return response({ error: { code: 'AUTH_REQUIRED' } }, 401);
    }

    const retentionMs = dependencies.retentionMs ?? DEFAULT_RETENTION_MS;
    if (!Number.isFinite(retentionMs) || retentionMs <= 0 || retentionMs > DEFAULT_RETENTION_MS) {
      return response({ error: { code: 'CLEANUP_UNAVAILABLE' } }, 503);
    }
    const cutoff = new Date((dependencies.now ?? (() => new Date()))().getTime() - retentionMs);
    try {
      const cleanupTimeoutMs = dependencies.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS;
      if (!Number.isFinite(cleanupTimeoutMs) || cleanupTimeoutMs <= 0) throw new Error('CLEANUP_UNAVAILABLE');
      const result = await withCleanupDeadline(
        cleanupExpiredScans(dependencies.createRepository(), cutoff),
        cleanupTimeoutMs,
      );
      return response(result, 200);
    } catch {
      return response({ error: { code: 'CLEANUP_UNAVAILABLE' } }, 503);
    }
  };
}

interface PhotoScanRow {
  created_at: string;
  id: string;
  storage_path: string;
}

interface StorageObjectRow { created_at: string | null; name: string }

export class SupabaseScanCleanupRepository implements ScanCleanupRepository {
  constructor(private readonly client: SupabaseClient) {}

  async listScans(): Promise<PhotoScanCleanupRecord[]> {
    const scans: PhotoScanCleanupRecord[] = [];
    let cursor = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const { data, error } = await this.client.from('photo_scans')
        .select('id, storage_path, created_at')
        .gt('id', cursor)
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);
      if (error) throw new Error('SCAN_LIST_FAILED');
      const rows = (data ?? []) as PhotoScanRow[];
      scans.push(...rows.map((row) => ({
        createdAt: row.created_at,
        id: row.id,
        storagePath: row.storage_path,
      })));
      if (rows.length < PAGE_SIZE) return scans;
      cursor = rows[rows.length - 1].id;
    }
  }

  async visitStorageObjects(visitor: (object: StoredScanObject) => Promise<void>): Promise<void> {
    let cursor = '';
    for (;;) {
      const { data, error } = await this.client.rpc('list_food_scan_objects_page', {
        after_name: cursor,
        owner_prefix: null,
        page_size: PAGE_SIZE,
      });
      if (error) throw new Error('STORAGE_LIST_FAILED');
      const page = (data ?? []) as StorageObjectRow[];
      for (const row of page) await visitor({ createdAt: row.created_at, path: row.name });
      if (page.length < PAGE_SIZE) return;
      cursor = page[page.length - 1].name;
    }
  }

  async removeScanRecord(id: string): Promise<void> {
    const { error } = await this.client.from('photo_scans').delete().eq('id', id);
    if (error) throw new Error('SCAN_DELETE_FAILED');
  }

  async removeStorageObject(path: string): Promise<void> {
    const { error } = await this.client.storage.from('food-scans').remove([path]);
    if (error) throw new Error('STORAGE_DELETE_FAILED');
  }
}

function environment(): EnvironmentReader | undefined {
  return (globalThis as typeof globalThis & { Deno?: { env?: EnvironmentReader } }).Deno?.env;
}

function environmentValue(name: string): string | undefined {
  return environment()?.get(name) ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
}

function productionAuthorize(request: Request): boolean {
  const serviceRoleKey = environmentValue('SUPABASE_SERVICE_ROLE_KEY');
  return Boolean(serviceRoleKey) && request.headers.get('authorization') === `Bearer ${serviceRoleKey}`;
}

function productionRepository(): ScanCleanupRepository {
  const url = environmentValue('SUPABASE_URL');
  const serviceRoleKey = environmentValue('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) throw new Error('Missing cleanup service configuration');
  return new SupabaseScanCleanupRepository(createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  }));
}

function configuredRetentionMs(): number {
  const configuredHours = Number(environmentValue('PHOTO_SCAN_RETENTION_HOURS') ?? '23');
  return configuredHours * 60 * 60 * 1_000;
}

interface DenoRuntime {
  serve(handler: (request: Request) => Promise<Response>): void;
}

const runtime = (globalThis as typeof globalThis & { Deno?: DenoRuntime }).Deno;
if ((import.meta as ImportMeta & { main?: boolean }).main && runtime) {
  runtime.serve(createDeleteExpiredScansHandler({
    authorize: productionAuthorize,
    createRepository: productionRepository,
    retentionMs: configuredRetentionMs(),
  }));
}
