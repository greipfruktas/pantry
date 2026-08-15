import assert from 'node:assert/strict';

import { listStorageObjectsRecursively } from './list-storage.ts';

type TestRegistrar = (name: string, test: () => void | Promise<void>) => void;
const deno = (globalThis as typeof globalThis & { Deno?: { test: TestRegistrar } }).Deno;
const testCase: TestRegistrar = deno?.test ?? ((name, test) => {
  const vitestTest = (globalThis as typeof globalThis & { test: TestRegistrar }).test;
  vitestTest(name, test);
});

testCase('recursively enumerates nested Storage objects across pages', async () => {
  const entries = new Map<string, Array<{
    created_at?: string;
    id: string | null;
    name: string;
  }>>([
    ['', [
      { id: null, name: 'owner-a' },
      { id: 'root-object', name: 'unowned.jpg', created_at: '2026-08-01T00:00:00.000Z' },
    ]],
    ['owner-a', [
      { id: 'first-object', name: 'first.jpg', created_at: '2026-08-01T00:00:00.000Z' },
      { id: null, name: 'nested' },
      { id: 'second-object', name: 'second.jpg', created_at: '2026-08-02T00:00:00.000Z' },
    ]],
    ['owner-a/nested', [{ id: null, name: 'deeper' }]],
    ['owner-a/nested/deeper', [
      { id: 'deep-object', name: 'deep.jpg', created_at: '2026-08-03T00:00:00.000Z' },
    ]],
  ]);

  const objects = await listStorageObjectsRecursively(async (prefix, offset, limit) => ({
    data: (entries.get(prefix) ?? []).slice(offset, offset + limit),
    error: null,
  }), '', 2);

  assert.deepEqual(objects, [
    { createdAt: '2026-08-01T00:00:00.000Z', path: 'unowned.jpg' },
    { createdAt: '2026-08-01T00:00:00.000Z', path: 'owner-a/first.jpg' },
    { createdAt: '2026-08-02T00:00:00.000Z', path: 'owner-a/second.jpg' },
    { createdAt: '2026-08-03T00:00:00.000Z', path: 'owner-a/nested/deeper/deep.jpg' },
  ]);
});

testCase('fails closed when any Storage page cannot be listed', async () => {
  await assert.rejects(
    () => listStorageObjectsRecursively(async () => ({ data: [], error: new Error('private') })),
    /STORAGE_LIST_FAILED/u,
  );
});
