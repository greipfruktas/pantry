import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// The one-hour safety margin lets an hourly scheduler uphold the public 24-hour maximum.
const DEFAULT_RETENTION_MS = 23 * 60 * 60 * 1_000;
const DEFAULT_CLEANUP_TIMEOUT_MS = 50_000;
const PAGE_SIZE = 1_000;
const DELETE_BATCH_SIZE = 100;
const EMPTY_UUID_CURSOR = '00000000-0000-0000-0000-000000000000';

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

export interface IncrementalCleanupRepository {
  loadCheckpoint(): Promise<{ objectCursor: string; scanCursor: string }>;
  listObjectPage(after: string, cutoff: Date, limit: number): Promise<Array<{ path: string; removable: boolean }>>;
  listScanPage(after: string, cutoff: Date, limit: number): Promise<Array<{ id: string; removable: boolean }>>;
  clearObjectFailure(path: string): Promise<void>;
  recordObjectFailure(path: string): Promise<void>;
  removeExpiredScanRecordsForPath(path: string, cutoff: Date): Promise<number>;
  removeScanRecord(id: string): Promise<void>;
  removeStorageObject(path: string): Promise<void>;
  saveCheckpoint(
    checkpoint: { objectCursor: string; scanCursor: string },
    expected: { objectCursor: string; scanCursor: string },
  ): Promise<boolean>;
}

export interface DeleteExpiredScansDependencies {
  authorize(request: Request): boolean | Promise<boolean>;
  createRepository(): IncrementalCleanupRepository;
  now?: () => Date;
  retentionMs?: number;
  cleanupTimeoutMs?: number;
}

export async function cleanupExpiredScansIncrementally(
  repository: IncrementalCleanupRepository,
  cutoff: Date,
  pageSize = PAGE_SIZE,
): Promise<{ deletedObjects: number; deletedRecords: number }> {
  const checkpoint = await repository.loadCheckpoint();
  const objects = await repository.listObjectPage(checkpoint.objectCursor, cutoff, pageSize);
  const removableObjects = objects.filter((item) => item.removable);
  const objectResults = await Promise.allSettled(removableObjects.map(async (item) => {
    try {
      const deletedRecords = await repository.removeExpiredScanRecordsForPath(item.path, cutoff);
      await repository.removeStorageObject(item.path);
      await repository.clearObjectFailure(item.path);
      return deletedRecords;
    } catch (error) {
      await repository.recordObjectFailure(item.path);
      throw error;
    }
  }));
  const objectFailed = objectResults.some((result) => result.status === 'rejected');
  const objectCursor = objects.length < pageSize ? '' : objects[objects.length - 1].path;
  const afterObjects = { objectCursor, scanCursor: checkpoint.scanCursor };
  if (!await repository.saveCheckpoint(afterObjects, checkpoint)) throw new Error('CHECKPOINT_CONFLICT');

  const scans = await repository.listScanPage(checkpoint.scanCursor, cutoff, pageSize);
  const scanResults = await Promise.allSettled(scans.filter((item) => item.removable)
    .map((item) => repository.removeScanRecord(item.id)));
  const scanFailed = scanResults.some((result) => result.status === 'rejected');
  const scanCursor = scans.length < pageSize ? EMPTY_UUID_CURSOR : scans[scans.length - 1].id;
  if (!await repository.saveCheckpoint({ objectCursor, scanCursor }, afterObjects)) {
    throw new Error('CHECKPOINT_CONFLICT');
  }
  if (objectFailed || scanFailed) throw new Error('CLEANUP_PARTIAL_FAILURE');

  return {
    deletedObjects: objectResults.length,
    deletedRecords: objectResults.reduce((count, result) => (
      count + (result.status === 'fulfilled' ? result.value : 0)
    ), scanResults.length),
  };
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
        cleanupExpiredScansIncrementally(dependencies.createRepository(), cutoff),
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
interface CleanupObjectRow { name: string; removable: boolean }
interface CleanupScanRow { id: string; removable: boolean }

export class SupabaseScanCleanupRepository implements IncrementalCleanupRepository {
  constructor(private readonly client: SupabaseClient) {}

  async loadCheckpoint(): Promise<{ objectCursor: string; scanCursor: string }> {
    const { data, error } = await this.client.from('photo_scan_cleanup_state')
      .select('object_cursor, scan_cursor').eq('singleton', true).single();
    if (error || !data) throw new Error('CHECKPOINT_LOAD_FAILED');
    const row = data as { object_cursor: string; scan_cursor: string };
    return { objectCursor: row.object_cursor, scanCursor: row.scan_cursor };
  }

  async listObjectPage(after: string, cutoff: Date, limit: number) {
    const { data, error } = await this.client.rpc('list_food_scan_cleanup_objects_page', {
      after_name: after, cutoff_at: cutoff.toISOString(), page_size: limit,
    });
    if (error) throw new Error('STORAGE_LIST_FAILED');
    return ((data ?? []) as CleanupObjectRow[]).map((row) => ({ path: row.name, removable: row.removable }));
  }

  async listScanPage(after: string, cutoff: Date, limit: number) {
    const { data, error } = await this.client.rpc('list_expired_scan_cleanup_page', {
      after_id: after, cutoff_at: cutoff.toISOString(), page_size: limit,
    });
    if (error) throw new Error('SCAN_LIST_FAILED');
    return (data ?? []) as CleanupScanRow[];
  }

  async saveCheckpoint(
    checkpoint: { objectCursor: string; scanCursor: string },
    expected: { objectCursor: string; scanCursor: string },
  ): Promise<boolean> {
    const { data, error } = await this.client.from('photo_scan_cleanup_state').update({
      object_cursor: checkpoint.objectCursor,
      scan_cursor: checkpoint.scanCursor,
      updated_at: new Date().toISOString(),
    }).eq('singleton', true)
      .eq('object_cursor', expected.objectCursor)
      .eq('scan_cursor', expected.scanCursor)
      .select('singleton');
    if (error) throw new Error('CHECKPOINT_SAVE_FAILED');
    return Array.isArray(data) && data.length === 1;
  }

  async removeExpiredScanRecordsForPath(path: string, cutoff: Date): Promise<number> {
    const { data, error } = await this.client.from('photo_scans').delete()
      .eq('storage_path', path).lt('created_at', cutoff.toISOString()).select('id');
    if (error) throw new Error('SCAN_DELETE_FAILED');
    return Array.isArray(data) ? data.length : 0;
  }

  async recordObjectFailure(path: string): Promise<void> {
    const { error } = await this.client.rpc('record_food_scan_cleanup_failure', { failed_path: path });
    if (error) throw new Error('FAILURE_RECORD_FAILED');
  }

  async clearObjectFailure(path: string): Promise<void> {
    const { error } = await this.client.from('photo_scan_cleanup_failures').delete().eq('path', path);
    if (error) throw new Error('FAILURE_CLEAR_FAILED');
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

function productionRepository(): IncrementalCleanupRepository {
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
