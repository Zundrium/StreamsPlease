import { isRecord } from '$lib/shared/guards';
import { normalizeProviderIndex } from '$lib/catalog/normalize';
import type { ArchiveIndex } from '$lib/catalog/types';

export {
  normalizeProviderIndex, normalizeRelationNode, normalizeSearchResponse, normalizeSeasonResponse
} from '$lib/catalog/normalize';

const OLD_INDEX_CACHE_KEY = 'streamsplease.provider-index.v1';
const PROVIDER_INDEX_CACHE_KEY = 'streamsplease.provider-index.v2';

export type CatalogCacheScope = 'native' | 'preview';

export interface CatalogStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface CatalogCacheOptions {
  configuredAt?: () => number | undefined;
  storage?: CatalogStorage;
  scope?: CatalogCacheScope;
  now?: () => number;
}

function storageForBrowser(): CatalogStorage | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export class CatalogStorageAccess {
  readonly now: () => number;
  private readonly storage: CatalogStorage | undefined;
  private readonly suffix: string;

  constructor(options: CatalogCacheOptions) {
    this.storage = options.storage ?? storageForBrowser();
    this.now = options.now ?? Date.now;
    this.suffix = options.scope === 'preview' ? '.preview' : '';
  }

  validTimestamp(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= this.now();
  }

  read(key: string, maximum = Number.POSITIVE_INFINITY): unknown {
    try {
      const raw = this.storage?.getItem(key + this.suffix);
      return raw && raw.length <= maximum ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  }

  write(key: string, value: string): boolean {
    try {
      this.storage?.setItem(key + this.suffix, value);
      return true;
    } catch {
      return false;
    }
  }

  retire(key: string, persist: () => boolean): void {
    const fullKey = key + this.suffix;
    try {
      if (!this.storage?.removeItem || this.storage.getItem(fullKey) === null) return;
      if (persist()) this.storage.removeItem(fullKey);
    } catch {
      return;
    }
  }
}

function readIndexes(cache: CatalogStorageAccess): Record<string, unknown> {
  const indexes = cache.read(PROVIDER_INDEX_CACHE_KEY);
  return isRecord(indexes) ? indexes : {};
}

function readIndex(
  cache: CatalogStorageAccess, provider: string, maxAgeMs: number, configuredAt?: number
): ArchiveIndex | undefined {
  const indexes = readIndexes(cache);
  const entry = Object.hasOwn(indexes, provider) ? indexes[provider] : undefined;
  if (!isRecord(entry) || entry.configuredAt !== configuredAt || !cache.validTimestamp(entry.savedAt)) return;
  if (Number.isNaN(maxAgeMs) || maxAgeMs < 0 || cache.now() - entry.savedAt > maxAgeMs) return;
  return normalizeProviderIndex(entry.data);
}

function writeIndex(cache: CatalogStorageAccess, provider: string, entry: object): void {
  cache.write(PROVIDER_INDEX_CACHE_KEY, JSON.stringify({ ...readIndexes(cache), [provider]: entry }));
}

export function createCatalogCache(options: CatalogCacheOptions = {}) {
  const cache = new CatalogStorageAccess(options);
  const { configuredAt = () => undefined } = options;
  cache.retire(OLD_INDEX_CACHE_KEY, () => true);
  return {
    configuredAt,
    loadIndex: (provider: string, maxAgeMs: number) => readIndex(cache, provider, maxAgeMs, configuredAt()),
    saveIndex(provider: string, value: ArchiveIndex, source = configuredAt()): void {
      const data = normalizeProviderIndex(value);
      if (data) writeIndex(cache, provider, { savedAt: cache.now(), configuredAt: source, data });
    },
    clearIndexes: () => cache.retire(PROVIDER_INDEX_CACHE_KEY, () => true)
  };
}
