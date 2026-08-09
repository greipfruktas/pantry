import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// The one-hour safety margin lets an hourly scheduler uphold the public 24-hour maximum.
const DEFAULT_RETENTION_MS = 23 * 60 * 60 * 1_000;
const PAGE_SIZE = 1_000;

interface EnvironmentReader {
  get(name: string): string | undefined;
}

export interface PhotoScanCleanupRecord {
  createdAt: string;
  id: string;
  storagePath: string;
}

export interface StoredScanObject {
  createdAt: string;
  path: string;
}

export interface ScanCleanupRepository {
  listScans(): Promise<PhotoScanCleanupRecord[]>;
  listStorageObjects(): Promise<StoredScanObject[]>;
  removeScanRecord(id: string): Promise<void>;
  removeStorageObject(path: string): Promise<void>;
}

export interface DeleteExpiredScansDependencies {
  authorize(request: Request): boolean | Promise<boolean>;
  createRepository(): ScanCleanupRepository;
  now?: () => Date;
  retentionMs?: number;
}

function timestampBefore(value: string, cutoff: Date): boolean {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp < cutoff.getTime();
}

export async function cleanupExpiredScans(
  repository: ScanCleanupRepository,
  cutoff: Date,
): Promise<{ deletedObjects: number; deletedRecords: number }> {
  const [scans, objects] = await Promise.all([
    repository.listScans(),
    repository.listStorageObjects(),
  ]);
  const expiredScans = scans.filter((scan) => timestampBefore(scan.createdAt, cutoff));
  const referencedPaths = new Set(scans.map((scan) => scan.storagePath));
  const expiredScanPaths = new Set(expiredScans.map((scan) => scan.storagePath));
  const pathsToRemove = new Set<string>();

  for (const object of objects) {
    if (
      expiredScanPaths.has(object.path) ||
      (!referencedPaths.has(object.path) && timestampBefore(object.createdAt, cutoff))
    ) {
      pathsToRemove.add(object.path);
    }
  }

  for (const path of pathsToRemove) {
    await repository.removeStorageObject(path);
  }
  for (const scan of expiredScans) {
    await repository.removeScanRecord(scan.id);
  }

  return {
    deletedObjects: pathsToRemove.size,
    deletedRecords: expiredScans.length,
  };
}

function response(body: unknown, status: number): Response {
  return Response.json(body, {
    headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
    status,
  });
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
    if (!Number.isFinite(retentionMs) || retentionMs <= 0) {
      return response({ error: { code: 'CLEANUP_UNAVAILABLE' } }, 503);
    }
    const cutoff = new Date((dependencies.now ?? (() => new Date()))().getTime() - retentionMs);
    try {
      const result = await cleanupExpiredScans(dependencies.createRepository(), cutoff);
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

export class SupabaseScanCleanupRepository implements ScanCleanupRepository {
  constructor(private readonly client: SupabaseClient) {}

  async listScans(): Promise<PhotoScanCleanupRecord[]> {
    const scans: PhotoScanCleanupRecord[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await this.client.from('photo_scans')
        .select('id, storage_path, created_at')
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw new Error('SCAN_LIST_FAILED');
      const rows = (data ?? []) as PhotoScanRow[];
      scans.push(...rows.map((row) => ({
        createdAt: row.created_at,
        id: row.id,
        storagePath: row.storage_path,
      })));
      if (rows.length < PAGE_SIZE) return scans;
    }
  }

  async listStorageObjects(): Promise<StoredScanObject[]> {
    const bucket = this.client.storage.from('food-scans');
    const objects: StoredScanObject[] = [];
    const folders: string[] = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await bucket.list('', {
        limit: PAGE_SIZE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      if (error) throw new Error('STORAGE_LIST_FAILED');
      for (const item of data) {
        if (item.id === null) folders.push(item.name);
        else if (item.created_at) objects.push({ createdAt: item.created_at, path: item.name });
      }
      if (data.length < PAGE_SIZE) break;
    }

    for (const folder of folders) {
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await bucket.list(folder, {
          limit: PAGE_SIZE,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        });
        if (error) throw new Error('STORAGE_LIST_FAILED');
        for (const item of data) {
          if (item.id !== null && item.created_at) {
            objects.push({ createdAt: item.created_at, path: `${folder}/${item.name}` });
          }
        }
        if (data.length < PAGE_SIZE) break;
      }
    }
    return objects;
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
