import { CatalogStorageAccess, type CatalogCacheOptions } from '$lib/catalog/cache';
import { isRecord } from '$lib/shared/guards';
import { validProviderId, validSeason } from '$lib/catalog/guards';
import { normalizeSeasonResponse } from '$lib/catalog/normalize';
import {
  catalogRequestKey, normalizeCatalogResponse, validCatalogRequest,
  type CatalogProviderResponse, type CatalogRequest
} from '$lib/catalog/providers';

const CACHE_KEY = 'streamsplease.catalog-results.v1';
const MAX_ENTRIES = 48;
const LEGACY_SEASON_KEY = 'streamsplease.season-cache.v1';
const MAX_CACHE_BYTES = 1_500_000;

export interface SavedCatalogResult {
  savedAt: number;
  data: CatalogProviderResponse;
}

interface StoredResult extends SavedCatalogResult {
  request: CatalogRequest;
}

function entryKey(provider: string, request: CatalogRequest): string {
  return `${provider}:${catalogRequestKey(request)}`;
}

function isRequest(value: unknown): value is CatalogRequest {
  if (!isRecord(value)) return false;
  if (value.kind === 'search') return typeof value.query === 'string';
  if (value.kind === 'recommendations') return Array.isArray(value.ids);
  return value.kind === 'season' && typeof value.year === 'number' && validSeason(value.season);
}

class ResultCache {
  private readonly storage: CatalogStorageAccess;
  private memory = new Map<string, StoredResult>();

  constructor(options: CatalogCacheOptions) {
    this.storage = new CatalogStorageAccess(options);
    this.loadStored();
    this.migrateLegacySeasons();
  }

  private loadStored(): void {
    const stored = this.storage.read(CACHE_KEY, MAX_CACHE_BYTES);
    if (!Array.isArray(stored) || stored.length > MAX_ENTRIES) return;
    for (const item of stored) {
      const entry = this.parseEntry(item);
      if (entry) this.memory.set(entryKey(entry.data.provider, entry.request), entry);
    }
  }

  private parseEntry(item: unknown): StoredResult | undefined {
    if (!isRecord(item) || !this.storage.validTimestamp(item.savedAt) || !isRecord(item.data)) return;
    const { request, savedAt } = item;
    if (!isRequest(request) || !validCatalogRequest(request)) return;
    const provider = item.data.provider;
    if (!validProviderId(provider)) return;
    const data = normalizeCatalogResponse(item.data, provider, request);
    return data && { savedAt, data, request };
  }

  private persist(): boolean {
    const retained = [...this.memory.entries()]
      .sort(([, a], [, b]) => b.savedAt - a.savedAt).slice(0, MAX_ENTRIES);
    const serialize = () => JSON.stringify(retained.map(([, entry]) => entry));
    let serialized = serialize();
    while (serialized.length > MAX_CACHE_BYTES && retained.length) {
      retained.pop();
      serialized = serialize();
    }
    this.memory = new Map(retained);
    return this.storage.write(CACHE_KEY, serialized);
  }

  private migrateLegacySeasons(): void {
    const stored = this.storage.read(LEGACY_SEASON_KEY, MAX_CACHE_BYTES);
    if (isRecord(stored) && isRecord(stored.entries)) {
      for (const [name, value] of Object.entries(stored.entries)) this.importSeason(name, value);
    }
    this.storage.retire(LEGACY_SEASON_KEY, () => this.persist());
  }

  private importSeason(name: string, value: unknown): void {
    if (!isRecord(value) || !this.storage.validTimestamp(value.savedAt)) return;
    const result = normalizeSeasonResponse(value.data);
    if (!result || name !== `${result.season}:${result.year}`) return;
    const { season, year, shows } = result;
    const request: CatalogRequest = { kind: 'season', season, year };
    const key = entryKey('anilist', request);
    if (this.memory.has(key)) return;
    this.memory.set(key, {
      savedAt: value.savedAt,
      data: { provider: 'anilist', items: shows, season, year, warnings: [] },
      request
    });
  }

  readonly load = (provider: string, request: CatalogRequest, maxAge: number): SavedCatalogResult | undefined => {
    if (!validCatalogRequest(request) || !Number.isFinite(maxAge) || maxAge < 0) return;
    const value = this.memory.get(entryKey(provider, request));
    if (!value || this.storage.now() < value.savedAt || this.storage.now() - value.savedAt > maxAge) return;
    return { savedAt: value.savedAt, data: structuredClone(value.data) };
  };

  readonly save = (request: CatalogRequest, value: CatalogProviderResponse): SavedCatalogResult => {
    const data = normalizeCatalogResponse(value, value.provider, request);
    if (!validCatalogRequest(request) || !data) throw new Error('Cannot cache invalid catalog data.');
    const savedAt = this.storage.now();
    this.memory.set(entryKey(data.provider, request), {
      savedAt,
      data: structuredClone(data),
      request: request.kind === 'recommendations' ? { ...request, ids: [...request.ids] } : { ...request }
    });
    this.persist();
    return { savedAt, data };
  };
}

export function createCatalogResultCache(options: CatalogCacheOptions = {}) {
  const { load, save } = new ResultCache(options);
  return { load, save };
}
