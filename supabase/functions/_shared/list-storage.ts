export interface StorageListEntry {
  created_at?: string | null;
  id: string | null;
  name: string;
}

export interface StorageListResult {
  data: StorageListEntry[];
  error: unknown;
}

export interface RecursivelyListedStorageObject {
  createdAt: string | null;
  path: string;
}

export type StoragePageLister = (
  prefix: string,
  offset: number,
  limit: number,
) => Promise<StorageListResult>;

function childPath(prefix: string, name: string): string {
  if (!name || name === '.' || name === '..' || name.includes('/')) {
    throw new Error('STORAGE_LIST_FAILED');
  }
  return prefix ? `${prefix}/${name}` : name;
}

export async function listStorageObjectsRecursively(
  listPage: StoragePageLister,
  root = '',
  pageSize = 1_000,
): Promise<RecursivelyListedStorageObject[]> {
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) {
    throw new Error('STORAGE_LIST_FAILED');
  }
  const folders = [root];
  const visited = new Set(folders);
  const objects: RecursivelyListedStorageObject[] = [];

  for (let folderIndex = 0; folderIndex < folders.length; folderIndex += 1) {
    const prefix = folders[folderIndex];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await listPage(prefix, offset, pageSize);
      if (error || !Array.isArray(data)) throw new Error('STORAGE_LIST_FAILED');
      for (const entry of data) {
        const path = childPath(prefix, entry.name);
        if (entry.id === null) {
          if (!visited.has(path)) {
            visited.add(path);
            folders.push(path);
          }
        } else {
          objects.push({ createdAt: entry.created_at ?? null, path });
        }
      }
      if (data.length < pageSize) break;
    }
  }

  return objects;
}
