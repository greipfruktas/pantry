import AsyncStorage from '@react-native-async-storage/async-storage';

const DRAFT_KEY_PREFIX = '@pantry-recipe/draft/v1';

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

export async function saveDraft<T>(name: string, draft: T, ownerId?: string): Promise<void> {
  const key = await storageKey(name, ownerId);
  await AsyncStorage.setItem(key, JSON.stringify(draft));
}

export async function loadDraft<T>(name: string, ownerId?: string): Promise<T | null> {
  const key = await storageKey(name, ownerId);
  const serialized = await AsyncStorage.getItem(key);
  if (serialized === null) return null;
  try {
    return JSON.parse(serialized) as T;
  } catch {
    await AsyncStorage.removeItem(key);
    return null;
  }
}

export async function clearDraft(name: string, ownerId?: string): Promise<void> {
  await AsyncStorage.removeItem(await storageKey(name, ownerId));
}

export async function clearAllDrafts(ownerId: string): Promise<void> {
  const ownerPrefix = `${DRAFT_KEY_PREFIX}/${encodeURIComponent(ownerId)}/`;
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(ownerPrefix));
  if (keys.length > 0) await AsyncStorage.multiRemove(keys);
}
