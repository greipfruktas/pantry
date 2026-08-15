import assert from 'node:assert/strict';

import {
  cleanupExpiredScans,
  cleanupExpiredScansIncrementally,
  createDeleteExpiredScansHandler,
  type PhotoScanCleanupRecord,
  type ScanCleanupRepository,
  type IncrementalCleanupRepository,
  type StoredScanObject,
} from './index.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

const CUTOFF = new Date('2026-08-08T12:00:00.000Z');
const EMPTY_UUID_CURSOR_FOR_TEST = '00000000-0000-0000-0000-000000000000';

class MemoryCleanupRepository implements ScanCleanupRepository, IncrementalCleanupRepository {
  readonly objectFailures = new Map<string, number>();
  readonly removedObjects: string[] = [];
  readonly removedRecords: string[] = [];
  checkpoint = { objectCursor: '', scanCursor: '00000000-0000-0000-0000-000000000000' };

  constructor(
    readonly scans: PhotoScanCleanupRecord[],
    readonly objects: StoredScanObject[],
  ) {}

  async listScans(): Promise<PhotoScanCleanupRecord[]> {
    return [...this.scans];
  }

  async loadCheckpoint() { return { ...this.checkpoint }; }

  async listObjectPage(after: string, cutoff: Date, limit: number) {
    return this.objects.filter((object) => object.path > after).sort((a, b) => a.path.localeCompare(b.path))
      .slice(0, limit).map((object) => ({
        path: object.path,
        removable: !this.scans.some((scan) => scan.storagePath === object.path && new Date(scan.createdAt) >= cutoff)
          && (new Date(object.createdAt ?? '') < cutoff
            || this.scans.some((scan) => scan.storagePath === object.path && new Date(scan.createdAt) < cutoff)),
      }));
  }

  async listScanPage(after: string, cutoff: Date, limit: number) {
    return this.scans.filter((scan) => scan.id > after && new Date(scan.createdAt) < cutoff)
      .sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit).map((scan) => ({
        id: scan.id,
        removable: !this.objects.some((object) => object.path === scan.storagePath)
          || this.scans.some((current) => current.storagePath === scan.storagePath && new Date(current.createdAt) >= cutoff),
      }));
  }

  async saveCheckpoint(
    checkpoint: { objectCursor: string; scanCursor: string },
    expected = this.checkpoint,
  ) {
    if (this.checkpoint.objectCursor !== expected.objectCursor || this.checkpoint.scanCursor !== expected.scanCursor) {
      return false;
    }
    this.checkpoint = { ...checkpoint };
    return true;
  }

  async removeExpiredScanRecordsForPath(path: string, cutoff: Date): Promise<number> {
    const ids = this.scans.filter((scan) => scan.storagePath === path && new Date(scan.createdAt) < cutoff)
      .map((scan) => scan.id);
    for (const id of ids) await this.removeScanRecord(id);
    return ids.length;
  }

  async recordObjectFailure(path: string): Promise<void> {
    this.objectFailures.set(path, (this.objectFailures.get(path) ?? 0) + 1);
  }

  async clearObjectFailure(path: string): Promise<void> {
    this.objectFailures.delete(path);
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
  repository.loadCheckpoint = () => new Promise(() => undefined);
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

testCase('checkpoints bounded pages so repeated runs make progress without global traversal', async () => {
  const repository = new MemoryCleanupRepository(
    [
      { createdAt: '2026-08-07T08:00:00.000Z', id: '00000000-0000-0000-0000-000000000001', storagePath: 'a.jpg' },
      { createdAt: '2026-08-07T08:00:00.000Z', id: '00000000-0000-0000-0000-000000000002', storagePath: 'b.jpg' },
    ],
    [
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'a.jpg' },
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'b.jpg' },
    ],
  );

  assert.deepEqual(await cleanupExpiredScansIncrementally(repository, CUTOFF, 1), {
    deletedObjects: 1, deletedRecords: 1,
  });
  assert.equal(repository.checkpoint.objectCursor, 'a.jpg');
  assert.equal(repository.checkpoint.scanCursor, '00000000-0000-0000-0000-000000000002');
  assert.deepEqual(await cleanupExpiredScansIncrementally(repository, CUTOFF, 1), {
    deletedObjects: 1, deletedRecords: 1,
  });
  assert.deepEqual(repository.removedObjects, ['a.jpg', 'b.jpg']);
  assert.deepEqual(repository.removedRecords, [
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002',
  ]);
});

testCase('records an object failure while advancing both pages so unrelated rows are not starved', async () => {
  const unrelatedId = '00000000-0000-0000-0000-000000000002';
  const repository = new MemoryCleanupRepository(
    [{ createdAt: '2026-08-07T08:00:00.000Z', id: unrelatedId, storagePath: 'already-gone.jpg' }],
    [
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'a-blocked.jpg' },
      { createdAt: '2026-08-07T08:00:00.000Z', path: 'b-removable.jpg' },
    ],
  );
  const remove = repository.removeStorageObject.bind(repository);
  repository.removeStorageObject = async (path) => {
    if (path === 'a-blocked.jpg') throw new Error('persistent');
    await remove(path);
  };

  await assert.rejects(() => cleanupExpiredScansIncrementally(repository, CUTOFF, 1), /CLEANUP_PARTIAL_FAILURE/);
  assert.equal(repository.checkpoint.objectCursor, 'a-blocked.jpg');
  assert.equal(repository.checkpoint.scanCursor, unrelatedId);
  assert.equal(repository.objectFailures.get('a-blocked.jpg'), 1);
  assert.deepEqual(repository.removedRecords, [unrelatedId]);

  await cleanupExpiredScansIncrementally(repository, CUTOFF, 1);
  assert.deepEqual(repository.removedObjects, ['b-removable.jpg']);
  assert.equal(repository.checkpoint.objectCursor, 'b-removable.jpg');

  await cleanupExpiredScansIncrementally(repository, CUTOFF, 1);
  await assert.rejects(() => cleanupExpiredScansIncrementally(repository, CUTOFF, 1), /CLEANUP_PARTIAL_FAILURE/);
  assert.equal(repository.objectFailures.get('a-blocked.jpg'), 2);
});

testCase('advances the scan checkpoint after a row deletion failure so later rows are not starved', async () => {
  const id = '00000000-0000-0000-0000-000000000001';
  const repository = new MemoryCleanupRepository(
    [{ createdAt: '2026-08-07T08:00:00.000Z', id, storagePath: 'missing.jpg' }],
    [],
  );
  repository.removeScanRecord = async () => { throw new Error('transient'); };

  await assert.rejects(() => cleanupExpiredScansIncrementally(repository, CUTOFF, 1), /CLEANUP_PARTIAL_FAILURE/);
  assert.equal(repository.checkpoint.scanCursor, id);
});

testCase('deletes expired records with their object even when the scan cursor has passed them', async () => {
  const id = '00000000-0000-0000-0000-000000000001';
  const repository = new MemoryCleanupRepository(
    [{ createdAt: '2026-08-07T08:00:00.000Z', id, storagePath: 'a.jpg' }],
    [{ createdAt: '2026-08-07T08:00:00.000Z', path: 'a.jpg' }],
  );
  repository.checkpoint.scanCursor = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

  assert.deepEqual(await cleanupExpiredScansIncrementally(repository, CUTOFF, 1), {
    deletedObjects: 1, deletedRecords: 1,
  });
  assert.deepEqual(repository.removedRecords, [id]);
});

testCase('rejects a stale checkpoint writer instead of rewinding concurrent progress', async () => {
  const repository = new MemoryCleanupRepository([], []);
  repository.saveCheckpoint = async (_checkpoint, expected) => {
    assert.deepEqual(expected, { objectCursor: '', scanCursor: EMPTY_UUID_CURSOR_FOR_TEST });
    return false;
  };

  await assert.rejects(() => cleanupExpiredScansIncrementally(repository, CUTOFF, 1), /CHECKPOINT_CONFLICT/);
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
