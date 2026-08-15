import assert from 'node:assert/strict';

import {
  createManageAccountDataHandler,
  deleteOwnedScans,
  type AccountDataRepository,
  type OwnedScanDeletionStore,
} from './index.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function repository(events: string[]): AccountDataRepository {
  return {
    beginAccountDeletion: async (userId) => { events.push(`block:${userId}`); },
    clearCleanupFailures: async (userId) => { events.push(`failures:${userId}`); },
    deleteAccount: async (userId) => { events.push(`account:${userId}`); },
    deleteScans: async (userId) => {
      events.push(`scans:${userId}`);
      return { deletedObjects: 2, deletedRecords: 1 };
    },
  };
}

function request(body: unknown, authorization = 'Bearer owner-token') {
  return new Request('http://localhost/manage-account-data', {
    body: JSON.stringify(body),
    headers: { authorization, 'content-type': 'application/json' },
    method: 'POST',
  });
}

testCase('deletes only the authenticated owner scans and orphan objects', async () => {
  const events: string[] = [];
  const response = await createManageAccountDataHandler({
    authenticate: async () => ({ userId: USER_ID }),
    createRepository: () => repository(events),
  })(request({ action: 'delete-scans' }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deletedObjects: 2, deletedRecords: 1 });
  assert.deepEqual(events, [`scans:${USER_ID}`, `failures:${USER_ID}`]);
});

testCase('requires an exact explicit confirmation before deleting an account', async () => {
  const events: string[] = [];
  const handle = createManageAccountDataHandler({
    authenticate: async () => ({ userId: USER_ID }),
    createRepository: () => repository(events),
  });

  const response = await handle(request({ action: 'delete-account', confirmation: 'delete' }));

  assert.equal(response.status, 400);
  assert.deepEqual(events, []);
});

testCase('blocks uploads before removing scans and the database-backed account', async () => {
  const events: string[] = [];
  const response = await createManageAccountDataHandler({
    authenticate: async () => ({ userId: USER_ID }),
    createRepository: () => repository(events),
  })(request({ action: 'delete-account', confirmation: 'DELETE' }));

  assert.equal(response.status, 200);
  assert.deepEqual(events, [
    `block:${USER_ID}`,
    `scans:${USER_ID}`,
    `failures:${USER_ID}`,
    `scans:${USER_ID}`,
    `account:${USER_ID}`,
  ]);
});

testCase('rejects unauthenticated requests before creating a service repository', async () => {
  let repositoryCreated = false;
  const response = await createManageAccountDataHandler({
    authenticate: async () => null,
    createRepository: () => {
      repositoryCreated = true;
      return repository([]);
    },
  })(request({ action: 'delete-scans' }, 'Bearer invalid'));

  assert.equal(response.status, 401);
  assert.equal(repositoryCreated, false);
});

testCase('bounds a stalled authenticated request body read', async () => {
  let cancelled = false;
  let repositoryCreated = false;
  const body = new ReadableStream<Uint8Array>({
    cancel: () => { cancelled = true; },
    start: (controller) => {
      controller.enqueue(new TextEncoder().encode('{"action":'));
    },
  });
  const stalledRequest = new Request('http://localhost/manage-account-data', {
    body,
    headers: { authorization: 'Bearer owner-token', 'content-type': 'application/json' },
    method: 'POST',
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
  let guard: ReturnType<typeof setTimeout> | undefined;
  const guardPromise = new Promise<never>((_resolve, reject) => {
    guard = setTimeout(() => reject(new Error('request body read did not settle')), 250);
  });
  let response: Response;
  try {
    response = await Promise.race([
      createManageAccountDataHandler({
        authenticate: async () => ({ userId: USER_ID }),
        bodyTimeoutMs: 5,
        createRepository: () => {
          repositoryCreated = true;
          return repository([]);
        },
      })(stalledRequest),
      guardPromise,
    ]);
  } finally {
    if (guard !== undefined) clearTimeout(guard);
  }

  assert.equal(response.status, 400);
  assert.equal(repositoryCreated, false);
  assert.equal(cancelled, true);
});

testCase('deletes referenced and orphan owner objects before rows and is idempotent', async () => {
  const events: string[] = [];
  const scans = [{ id: 'scan-1', storage_path: `${USER_ID}/referenced.jpg` }];
  const objects = [`${USER_ID}/referenced.jpg`, `${USER_ID}/orphan.jpg`];
  const store: OwnedScanDeletionStore = {
    listOwnedObjects: async () => [...objects],
    listOwnedScans: async () => [...scans],
    removeOwnedObject: async (path) => {
      events.push(`object:${path}`);
      const index = objects.indexOf(path);
      if (index >= 0) objects.splice(index, 1);
    },
    removeOwnedRecords: async (userId) => {
      events.push(`records:${userId}`);
      scans.splice(0);
    },
  };

  const first = await deleteOwnedScans(store, USER_ID);
  const second = await deleteOwnedScans(store, USER_ID);

  assert.deepEqual(first, { deletedObjects: 2, deletedRecords: 1 });
  assert.deepEqual(second, { deletedObjects: 0, deletedRecords: 0 });
  assert.deepEqual(events.slice(0, 3), [
    `object:${USER_ID}/referenced.jpg`,
    `object:${USER_ID}/orphan.jpg`,
    `records:${USER_ID}`,
  ]);
});

testCase('fails closed before deletion when a scan path is outside the owner prefix', async () => {
  const events: string[] = [];
  const store: OwnedScanDeletionStore = {
    listOwnedObjects: async () => [`${USER_ID}/owned.jpg`],
    listOwnedScans: async () => [{ id: 'scan-1', storage_path: 'another-owner/object.jpg' }],
    removeOwnedObject: async (path) => { events.push(`object:${path}`); },
    removeOwnedRecords: async (userId) => { events.push(`records:${userId}`); },
  };

  await assert.rejects(() => deleteOwnedScans(store, USER_ID), /SCAN_OWNER_MISMATCH/u);
  assert.deepEqual(events, []);
});
