import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

const storage = new Map<string, string>();
let authenticatedUserId = 'user-one';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: vi.fn(async () => [...storage.keys()]),
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    multiRemove: vi.fn(async (keys: string[]) => {
      for (const key of keys) storage.delete(key);
    }),
    removeItem: vi.fn(async (key: string) => { storage.delete(key); }),
    setItem: vi.fn(async (key: string, value: string) => { storage.set(key, value); }),
  },
}));

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: authenticatedUserId ? { id: authenticatedUserId } : null },
        error: null,
      })),
    },
  },
}));

import {
  clearAllDrafts,
  clearDraft,
  loadDraft,
  PersistedDraftAuthError,
  saveDraft,
  scheduleDraftSave,
} from './persisted-drafts';

describe('persisted drafts', () => {
  beforeEach(() => {
    authenticatedUserId = 'user-one';
    storage.clear();
    vi.clearAllMocks();
  });

  it('restores a generation draft after a failed request', async () => {
    await saveDraft('cook', {
      allowOptional: false,
      ingredients: [{ name: 'egg' }],
      servings: 2,
    });

    await expect(loadDraft('cook')).resolves.toMatchObject({
      allowOptional: false,
      servings: 2,
    });
  });

  it('does not expose one account draft to another authenticated account', async () => {
    await saveDraft('cook', { ingredients: [{ name: 'tomato' }], servings: 1 });

    authenticatedUserId = 'user-two';

    await expect(loadDraft('cook')).resolves.toBeNull();
  });

  it('accepts a known authenticated owner without another auth request', async () => {
    vi.mocked(supabase.auth.getUser).mockClear();

    await saveDraft('cook', { servings: 3 }, 'known-owner');
    await expect(loadDraft('cook', 'known-owner')).resolves.toEqual({ servings: 3 });

    expect(supabase.auth.getUser).not.toHaveBeenCalled();
  });

  it('clears only the current account draft after a successful save', async () => {
    await saveDraft('recipe-editor', { title: 'First account recipe' });
    authenticatedUserId = 'user-two';
    await saveDraft('recipe-editor', { title: 'Second account recipe' });

    await clearDraft('recipe-editor');

    await expect(loadDraft('recipe-editor')).resolves.toBeNull();
    authenticatedUserId = 'user-one';
    await expect(loadDraft<{ title: string }>('recipe-editor')).resolves.toEqual({
      title: 'First account recipe',
    });
  });

  it('refuses to persist a draft without an authenticated owner', async () => {
    authenticatedUserId = '';

    await expect(saveDraft('cook', { servings: 2 })).rejects.toBeInstanceOf(
      PersistedDraftAuthError,
    );
  });

  it('discards a corrupted draft instead of crashing the form', async () => {
    await saveDraft('cook', { servings: 2 });
    const [key] = storage.keys();
    storage.set(key, '{not-json');

    await expect(loadDraft('cook')).resolves.toBeNull();
    expect(storage.has(key)).toBe(false);
  });

  it('clears every local draft for a deleted account without touching another account', async () => {
    await saveDraft('cook', { servings: 2 }, 'user-one');
    await saveDraft('recipe:one', { title: 'First' }, 'user-one');
    await saveDraft('cook', { servings: 4 }, 'user-two');

    await clearAllDrafts('user-one');

    await expect(loadDraft('cook', 'user-one')).resolves.toBeNull();
    await expect(loadDraft('recipe:one', 'user-one')).resolves.toBeNull();
    await expect(loadDraft('cook', 'user-two')).resolves.toEqual({ servings: 4 });
  });

  it('does not resurrect a draft when an already-started save finishes after clear', async () => {
    const saveStarted = deferred();
    const finishSave = deferred();
    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (key, value) => {
      saveStarted.resolve();
      await finishSave.promise;
      storage.set(key, value);
    });

    const saving = saveDraft('cook', { servings: 2 }, 'user-one');
    await saveStarted.promise;
    const clearing = clearDraft('cook', 'user-one');
    finishSave.resolve();
    await Promise.all([saving, clearing]);

    await expect(loadDraft('cook', 'user-one')).resolves.toBeNull();
  });

  it('orders account-wide clearing after any already-started draft save', async () => {
    const saveStarted = deferred();
    const finishSave = deferred();
    vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (key, value) => {
      saveStarted.resolve();
      await finishSave.promise;
      storage.set(key, value);
    });

    const saving = saveDraft('recipe:one', { title: 'Private' }, 'user-one');
    await saveStarted.promise;
    const clearing = clearAllDrafts('user-one');
    finishSave.resolve();
    await Promise.all([saving, clearing]);

    await expect(loadDraft('recipe:one', 'user-one')).resolves.toBeNull();
  });

  it('blocks late local writes after an account owner is retired', async () => {
    await clearAllDrafts('retired-owner', { preventFutureWrites: true });
    vi.mocked(AsyncStorage.setItem).mockClear();

    await saveDraft('cook', { servings: 2 }, 'retired-owner');

    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  it('invalidates a scheduled draft write when its submitted revision is cleared first', async () => {
    vi.useFakeTimers();
    const revision = { current: 1 };
    const write = vi.fn();
    scheduleDraftSave(revision, write);

    revision.current = 0;
    await vi.advanceTimersByTimeAsync(150);

    expect(write).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
