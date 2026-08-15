import assert from 'node:assert/strict';

import {
  cleanupExpiredScans,
  createDeleteExpiredScansHandler,
  type PhotoScanCleanupRecord,
  type ScanCleanupRepository,
  type StoredScanObject,
} from './index.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

const CUTOFF = new Date('2026-08-08T12:00:00.000Z');

class MemoryCleanupRepository implements ScanCleanupRepository {
  readonly removedObjects: string[] = [];
  readonly removedRecords: string[] = [];

  constructor(
    readonly scans: PhotoScanCleanupRecord[],
    readonly objects: StoredScanObject[],
  ) {}

  async listScans(): Promise<PhotoScanCleanupRecord[]> {
    return [...this.scans];
  }

  async visitStorageObjects(visitor: (object: StoredScanObject) => Promise<void>): Promise<void> {
    for (const object of [...this.objects]) await visitor(object);
  }

  async removeScanRecord(id: string): Promise<void> {
    this.removedRecords.push(id);
    const index = this.scans.findIndex((scan) => scan.id === id);
    if (index >= 0) this.scans.splice(index, 1);
  }

  async removeStorageObject(path: string): Promise<void> {
    this.removedObjects.push(path);
    const index = this.objects.findIndex((object) => object.path === path);
    if (index >= 0) this.objects.splice(index, 1);
  }
}

testCase('removes only an expired scan row and its matching Storage object', async () => {
  const repository = new MemoryCleanupRepository(
    [
      {
        createdAt: '2026-08-07T08:00:00.000Z',
        id: 'expired-scan',
        storagePath: 'owner-a/expired.jpg',
      },
      {
        createdAt: '2026-08-09T08:00:00.000Z',
        id: 'current-scan',
        storagePath: 'owner-a/current.jpg',
      },
    ],
    [
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'owner-a/expired.jpg' },
      { createdAt: '2026-08-09T08:00:00.000Z', path: 'owner-a/current.jpg' },
    ],
  );

  const result = await cleanupExpiredScans(repository, CUTOFF);

  assert.deepEqual(repository.removedObjects, ['owner-a/expired.jpg']);
  assert.deepEqual(repository.removedRecords, ['expired-scan']);
  assert.deepEqual(result, { deletedObjects: 1, deletedRecords: 1 });
});

testCase('removes retention-expired orphan objects without touching current objects', async () => {
  const repository = new MemoryCleanupRepository(
    [{
      createdAt: '2026-08-09T08:00:00.000Z',
      id: 'current-scan',
      storagePath: 'owner-a/current.jpg',
    }],
    [
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'owner-b/orphan.jpg' },
      { createdAt: '2026-08-09T08:00:00.000Z', path: 'owner-a/current.jpg' },
      { createdAt: '2026-08-09T08:00:00.000Z', path: 'owner-c/new-orphan.jpg' },
    ],
  );

  const first = await cleanupExpiredScans(repository, CUTOFF);
  const second = await cleanupExpiredScans(repository, CUTOFF);

  assert.deepEqual(repository.removedObjects, ['owner-b/orphan.jpg']);
  assert.deepEqual(repository.removedRecords, []);
  assert.deepEqual(first, { deletedObjects: 1, deletedRecords: 0 });
  assert.deepEqual(second, { deletedObjects: 0, deletedRecords: 0 });
});

testCase('rejects non-service requests before reading scan or Storage data', async () => {
  let repositoryUsed = false;
  const handle = createDeleteExpiredScansHandler({
    authorize: () => false,
    createRepository: () => {
      repositoryUsed = true;
      return new MemoryCleanupRepository([], []);
    },
    now: () => new Date('2026-08-09T12:00:00.000Z'),
    retentionMs: 86_400_000,
  });

  const response = await handle(new Request('http://localhost/delete-expired-scans', {
    headers: { authorization: 'Bearer public-token' },
    method: 'POST',
  }));

  assert.equal(response.status, 401);
  assert.equal(repositoryUsed, false);
});

testCase('uses a 23-hour default cutoff so an hourly schedule stays within 24 hours', async () => {
  const repository = new MemoryCleanupRepository(
    [
      {
        createdAt: '2026-08-08T12:29:59.000Z',
        id: 'ready-before-next-hour',
        storagePath: 'owner-a/ready.jpg',
      },
      {
        createdAt: '2026-08-08T13:30:01.000Z',
        id: 'not-ready',
        storagePath: 'owner-a/current.jpg',
      },
    ],
    [
      { createdAt: '2026-08-08T12:29:59.000Z', path: 'owner-a/ready.jpg' },
      { createdAt: '2026-08-08T13:30:01.000Z', path: 'owner-a/current.jpg' },
    ],
  );
  const handle = createDeleteExpiredScansHandler({
    authorize: () => true,
    createRepository: () => repository,
    now: () => new Date('2026-08-09T12:00:00.000Z'),
  });

  const response = await handle(new Request('http://localhost/delete-expired-scans', {
    headers: { authorization: 'Bearer service-role' },
    method: 'POST',
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(repository.removedRecords, ['ready-before-next-hour']);
  assert.deepEqual(repository.removedObjects, ['owner-a/ready.jpg']);
});

testCase('rejects retention configuration that can violate the 24-hour promise', async () => {
  let repositoryCreated = false;
  const response = await createDeleteExpiredScansHandler({
    authorize: () => true,
    createRepository: () => {
      repositoryCreated = true;
      return new MemoryCleanupRepository([], []);
    },
    retentionMs: 24 * 60 * 60 * 1_000,
  })(new Request('http://localhost/delete-expired-scans', { method: 'POST' }));

  assert.equal(response.status, 503);
  assert.equal(repositoryCreated, false);
  assert.deepEqual(await response.json(), { error: { code: 'CLEANUP_UNAVAILABLE' } });
});

testCase('returns a stable failure when cleanup cannot finish before its invocation deadline', async () => {
  const repository = new MemoryCleanupRepository([], []);
  repository.listScans = () => new Promise(() => undefined);
  const response = await createDeleteExpiredScansHandler({
    authorize: () => true,
    cleanupTimeoutMs: 5,
    createRepository: () => repository,
  })(new Request('http://localhost/delete-expired-scans', { method: 'POST' }));

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: { code: 'CLEANUP_UNAVAILABLE' } });
});

testCase('continues cleanup after one object deletion fails without deleting its scan row', async () => {
  const repository = new MemoryCleanupRepository(
    [
      { createdAt: '2026-08-07T08:00:00.000Z', id: 'blocked', storagePath: 'owner-a/blocked.jpg' },
      { createdAt: '2026-08-07T08:00:00.000Z', id: 'deleted', storagePath: 'owner-b/deleted.jpg' },
    ],
    [
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'owner-a/blocked.jpg' },
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'owner-b/deleted.jpg' },
    ],
  );
  const remove = repository.removeStorageObject.bind(repository);
  repository.removeStorageObject = async (path) => {
    if (path === 'owner-a/blocked.jpg') throw new Error('transient');
    await remove(path);
  };

  await assert.rejects(() => cleanupExpiredScans(repository, CUTOFF), /CLEANUP_PARTIAL_FAILURE/);
  assert.deepEqual(repository.removedObjects, ['owner-b/deleted.jpg']);
  assert.deepEqual(repository.removedRecords, ['deleted']);
});

testCase('keeps an object when a current record still references an expired record path', async () => {
  const repository = new MemoryCleanupRepository(
    [
      {
        createdAt: '2026-08-07T08:00:00.000Z',
        id: 'expired-scan',
        storagePath: 'owner-a/shared.jpg',
      },
      {
        createdAt: '2026-08-09T08:00:00.000Z',
        id: 'current-scan',
        storagePath: 'owner-a/shared.jpg',
      },
    ],
    [{ createdAt: '2026-08-07T08:00:00.000Z', path: 'owner-a/shared.jpg' }],
  );

  const result = await cleanupExpiredScans(repository, CUTOFF);

  assert.deepEqual(repository.removedObjects, []);
  assert.deepEqual(repository.removedRecords, ['expired-scan']);
  assert.deepEqual(result, { deletedObjects: 0, deletedRecords: 1 });
});
