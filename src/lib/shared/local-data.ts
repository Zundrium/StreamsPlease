import { isRecord } from '$lib/shared/guards';

export const REGENERABLE_CACHE_KEYS = [
  'streamsplease.catalog-results.v1',
  'streamsplease.season-cache.v1',
  'streamsplease.provider-index.v1'
];

function isQuotaError(reason: unknown): boolean {
  if (!isRecord(reason) && !(reason instanceof Error)) return false;
  const { name, code } = reason as { name?: unknown; code?: unknown };
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

export type LocalDataStorage = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'key' | 'length' | 'removeItem'>>;

function regenerableKeys(storage: LocalDataStorage) {
  const keys = new Set(REGENERABLE_CACHE_KEYS);
  if (!storage.key || storage.length === undefined) return [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && REGENERABLE_CACHE_KEYS.some(prefix => key.startsWith(prefix))) keys.add(key);
  }
  return keys;
}

function clearRegenerableCaches(storage: LocalDataStorage): void {
  if (!storage.removeItem) return;
  let keys;
  try {
    keys = regenerableKeys(storage);
  } catch {
    return;
  }
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch { continue; }
  }
}

export function writeLocalData(storage: LocalDataStorage, key: string, serialized: string): void {
  try {
    storage.setItem(key, serialized);
  } catch (reason) {
    if (!isQuotaError(reason)) throw reason;
    clearRegenerableCaches(storage);
    storage.setItem(key, serialized);
  }
}
