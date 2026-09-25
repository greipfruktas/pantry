import AsyncStorage from '@react-native-async-storage/async-storage';

const DRAFT_KEY_PREFIX = '@pantry-recipe/draft/v1';
let storageOperation = Promise.resolve();
const retiredOwners = new Set<string>();

export interface ClearAllDraftOptions {
  preventFutureWrites?: boolean;
}

export class PersistedDraftAuthError extends Error {
  constructor() {
    super('AUTH_REQUIRED');
    this.name = 'PersistedDraftAuthError';
  }
}

async function authenticatedOwnerId(): Promise<string> {
  const { supabase } = await import('./supabase');
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) throw new PersistedDraftAuthError();
  return data.user.id;
}

function draftStorageKey(ownerId: string, name: string): string {
  return `${DRAFT_KEY_PREFIX}/${encodeURIComponent(ownerId)}/${encodeURIComponent(name)}`;
}

async function storageKey(name: string, ownerId?: string): Promise<string> {
  return draftStorageKey(ownerId || await authenticatedOwnerId(), name);
}

function serializeStorageOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = storageOperation.then(operation, operation);
  storageOperation = result.then(() => undefined, () => undefined);
  return result;
}

export function scheduleDraftSave(
  revision: { current: number },
  save: () => void,
  delayMs = 150,
): ReturnType<typeof setTimeout> {
  const scheduledRevision = revision.current;
  return setTimeout(() => {
    if (scheduledRevision === 0 || revision.current !== scheduledRevision) return;
    save();
  }, delayMs);
}

export async function saveDraft<T>(name: string, draft: T, ownerId?: string): Promise<void> {
  const serialized = JSON.stringify(draft);
  if (ownerId && typeof window !== 'undefined' && window.localStorage) {
    if (!retiredOwners.has(ownerId)) {
      window.localStorage.setItem(draftStorageKey(ownerId, name), serialized);
    }
    return;
  }
  await serializeStorageOperation(async () => {
    const resolvedOwnerId = ownerId || await authenticatedOwnerId();
    if (retiredOwners.has(resolvedOwnerId)) return;
    const key = draftStorageKey(resolvedOwnerId, name);
    await AsyncStorage.setItem(key, serialized);
  });
}

export async function loadDraft<T>(name: string, ownerId?: string): Promise<T | null> {
  return await serializeStorageOperation(async () => {
    const resolvedOwnerId = ownerId || await authenticatedOwnerId();
    if (retiredOwners.has(resolvedOwnerId)) return null;
    const key = draftStorageKey(resolvedOwnerId, name);
    const serialized = await AsyncStorage.getItem(key);
    if (serialized === null) return null;
    try {
      return JSON.parse(serialized) as T;
    } catch {
      await AsyncStorage.removeItem(key);
      return null;
    }
  });
}

export async function clearDraft(name: string, ownerId?: string): Promise<void> {
  if (ownerId && typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(draftStorageKey(ownerId, name));
    return;
  }
  await serializeStorageOperation(async () => {
    await AsyncStorage.removeItem(await storageKey(name, ownerId));
  });
}

export async function clearAllDrafts(
  ownerId: string,
  options: ClearAllDraftOptions = {},
): Promise<void> {
  if (options.preventFutureWrites) retiredOwners.add(ownerId);
  if (typeof window !== 'undefined' && window.localStorage) {
    const ownerPrefix = `${DRAFT_KEY_PREFIX}/${encodeURIComponent(ownerId)}/`;
    const keys = Array.from({ length: window.localStorage.length }, (_value, index) => (
      window.localStorage.key(index)
    )).filter((key): key is string => Boolean(key?.startsWith(ownerPrefix)));
    for (const key of keys) window.localStorage.removeItem(key);
    return;
  }
  await serializeStorageOperation(async () => {
    const ownerPrefix = `${DRAFT_KEY_PREFIX}/${encodeURIComponent(ownerId)}/`;
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(ownerPrefix));
    if (keys.length > 0) await AsyncStorage.multiRemove(keys);
  });
}
