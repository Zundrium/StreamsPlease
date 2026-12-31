import { callBackend, isTauri, type BackendCall } from '$lib/backend/invoke';
import {
  loadSettings,
  normalizeCatalogProviderOrder,
  normalizeMyAnimeListClientId
} from '$lib/settings/preferences';
import { createCatalogCache, type CatalogCacheScope, type CatalogStorage } from '$lib/catalog/cache';
import { normalizeProviderIndex, normalizeSearchResponse, titlePage } from '$lib/catalog/normalize';
import type {
  AnimeSeason,
  AniListSeasonResponse,
  CatalogMedia,
  ArchiveIndex,
  ScheduleResponse,
  ShowDetails,
  TitleCategory
} from '$lib/catalog/types';
import type { SearchRelease } from '$lib/torrent/types';

import { createCatalogCoordinator } from '$lib/catalog/coordinator';
import { RequestPool, SeriesLinkCache, type RequestLimits } from '$lib/catalog/request-pool';
import { validCatalogId } from '$lib/catalog/guards';
import { catalogRequestKey, seasonItems, validSearchQuery, type CatalogRequest, type CatalogSearchResponse } from '$lib/catalog/providers';
import { normalizeSearchReleases, validTorrentId } from '$lib/torrent/releases/validation';
import { errorMessage } from '$lib/shared/errors';

const FIVE_MINUTES = 5 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MAX_STALE_INDEX_AGE = 30 * 24 * 60 * 60 * 1000;

export const POPULAR_PAGE = 50;

export interface PopularFilter {
  series: boolean;
  genre?: string;
}

export interface CatalogClientOptions extends RequestLimits {
  cacheScope?: CatalogCacheScope;
  storage?: CatalogStorage;
  now?: () => number;
  configuredAt?: () => number | undefined;
  providerOrder?: () => readonly string[];
  myAnimeListClientId?: () => string | undefined;
}

function normalizedKey(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function cacheScope(): CatalogCacheScope {
  return isTauri() ? 'native' : 'preview';
}

type Coordinator = ReturnType<typeof createCatalogCoordinator>;
type CatalogResult = Awaited<ReturnType<Coordinator['load']>>;

function searchResponse(response: CatalogResult): CatalogSearchResponse {
  return { results: response.data.items, provenance: response.provenance, cacheWarning: response.cacheWarning };
}

function fallback(value: ArchiveIndex | undefined, reason: unknown): ArchiveIndex {
  if (!value) throw reason;
  const message = errorMessage(reason);
  return { ...value, cacheWarning: `Catalog refresh failed: ${message}. Showing saved catalog data.` };
}

function normalizeTitles(value: unknown): CatalogMedia[] {
  const titles = Array.isArray(value) ? value.flatMap((item) => normalizeSearchResponse([item]) ?? []) : [];
  if (!titles.length || titles.some(({ page }) => !page)) throw new Error('The catalog returned invalid titles.');
  return titles;
}

function packEpisodes(episodes: unknown): number[] {
  if (!Array.isArray(episodes) || episodes.length > 10_000 ||
    !episodes.every((number) => Number.isInteger(number) && number > 0 && number <= 9999)) {
    throw new Error('The source returned an invalid episode list.');
  }
  return [...new Set<number>(episodes)].sort((a, b) => a - b);
}

class Client {
  private readonly call: BackendCall;
  private readonly pool: RequestPool;
  private readonly cache: ReturnType<typeof createCatalogCache>;
  private readonly coordinator: Coordinator;
  private readonly providerOrder: () => readonly string[];
  private readonly clientId: () => string | undefined;
  private lastClientId: string | undefined;
  private configuration = 0;

  readonly loadSeriesLinks: SeriesLinkCache['load'];

  constructor(call: BackendCall, options: CatalogClientOptions) {
    const now = options.now ?? Date.now;
    const storage = { scope: options.cacheScope ?? cacheScope(), storage: options.storage, now };
    this.call = call;
    this.cache = createCatalogCache({ ...storage, configuredAt: options.configuredAt });
    this.coordinator = createCatalogCoordinator(call, storage);
    this.pool = new RequestPool(now, options);
    this.loadSeriesLinks = new SeriesLinkCache(call, this.pool, now, options).load;
    this.providerOrder = options.providerOrder ?? (() => loadSettings().catalogProviderOrder);
    this.clientId = options.myAnimeListClientId ?? (() => loadSettings().myAnimeListClientId);
  }

  private lookup<T>(request: CatalogRequest, select: (result: CatalogResult) => T): Promise<T> {
    const order = normalizeCatalogProviderOrder(this.providerOrder());
    const clientId = normalizeMyAnimeListClientId(this.clientId());
    if (clientId !== this.lastClientId) {
      this.lastClientId = clientId;
      this.configuration += 1;
    }
    const key = `${catalogRequestKey(request)}:providers:${JSON.stringify(order)}:mal:${this.configuration}`;
    return this.pool.request(key, 0, async () => select(await this.coordinator.load(request, order, clientId)));
  }

  readonly clearProviders = (): void => {
    this.pool.clear();
    this.cache.clearIndexes();
  };

  readonly searchReleases = (provider: string, query: string): Promise<SearchRelease[]> => {
    if (!validSearchQuery(query)) return Promise.reject(new Error('Invalid release search.'));
    return this.pool.request(`releases:${provider}:${normalizedKey(query)}`, FIVE_MINUTES, async () =>
      normalizeSearchReleases(await this.call('provider_search', { provider, query: query.trim() })));
  };

  readonly loadPack = (provider: string, torrentId: string, infoHash: string): Promise<number[]> => {
    if (!validTorrentId(torrentId) || !/^[a-f0-9]{40}$/.test(infoHash)) {
      return Promise.reject(new Error('Invalid release.'));
    }
    return this.pool.request(`pack:${provider}:${infoHash}`, 30 * 60 * 1000, async () =>
      packEpisodes(await this.call('provider_pack_episodes', { provider, torrentId, infoHash })));
  };

  readonly loadMedia = (anilistId: number): Promise<CatalogMedia> => {
    if (!validCatalogId(anilistId)) return Promise.reject(new Error('Invalid AniList ID.'));
    return this.pool.request(`media:${anilistId}`, FIVE_MINUTES, async () => {
      const [media] = normalizeSearchResponse([await this.call('catalog_media', { anilistId })]) ?? [];
      if (!media || media.id !== anilistId) throw new Error('Invalid series details from AniList.');
      return media;
    });
  };

  readonly loadPopular = (filter: PopularFilter, skip = 0): Promise<CatalogMedia[]> => {
    const request = { ...filter, skip };
    return this.pool.request(`popular:${filter.series}:${filter.genre ?? ''}:${skip}`, HOUR, async () => {
      const page = await this.call('catalog_popular', { request });
      return Array.isArray(page) && !page.length ? [] : normalizeTitles(page);
    });
  };

  readonly loadSeasons = (page: string): Promise<CatalogMedia[]> => this.titles(page, true);

  readonly loadTitle = async (page: string): Promise<CatalogMedia> => {
    const titles = await this.titles(page, titlePage(page)?.season !== undefined);
    const title = titles.find((item) => item.page === page);
    if (!title) throw new Error('This title is no longer in the catalog.');
    return title;
  };

  private titles(page: string, series: boolean): Promise<CatalogMedia[]> {
    const id = titlePage(page)?.id;
    if (!id) return Promise.reject(new Error('Invalid title.'));
    return this.pool.request(`titles:${id}:${series}`, FIVE_MINUTES, async () =>
      normalizeTitles(await this.call('catalog_titles', { id, series })));
  }

  readonly loadSearch = (query: string, category?: TitleCategory): Promise<CatalogSearchResponse> =>
    this.lookup({ kind: 'search', query, ...(category === 'general' ? { category } : {}) }, searchResponse);

  readonly loadSeason = (season: AnimeSeason, year: number): Promise<AniListSeasonResponse> =>
    this.lookup({ kind: 'season', season, year }, (response) => ({
      season, year, shows: seasonItems(response.data),
      provenance: response.provenance, cacheWarning: response.cacheWarning
    }));

  readonly loadRecommendations = (ids: number[]): Promise<CatalogSearchResponse> => {
    if (ids.length < 1 || ids.length > 10 || !ids.every(validCatalogId)) {
      return Promise.reject(new Error('Invalid recommendation seeds.'));
    }
    const unique = [...new Set(ids)].sort((left, right) => left - right);
    return this.lookup({ kind: 'recommendations', ids: unique }, searchResponse);
  };

  readonly loadIndex = (provider: string): Promise<ArchiveIndex> => {
    const maxAge = 24 * 60 * 60 * 1000;
    const fresh = this.cache.loadIndex(provider, maxAge);
    if (fresh) return Promise.resolve(fresh);
    const stale = this.cache.loadIndex(provider, MAX_STALE_INDEX_AGE);
    return this.pool.request(`index:${provider}`, maxAge, () => this.fetchIndex(provider))
      .catch((reason: unknown) => fallback(stale, reason));
  };

  private async fetchIndex(provider: string): Promise<ArchiveIndex> {
    const generation = this.pool.generation;
    const source = this.cache.configuredAt();
    const response = normalizeProviderIndex(await this.call('provider_index', { provider }));
    if (!response) throw new Error('The source returned an invalid archive. Try again later.');
    if (generation === this.pool.generation) this.cache.saveIndex(provider, response, source);
    return response;
  }

  readonly loadSchedule = (provider: string, timezone: string): Promise<ScheduleResponse> =>
    this.pool.request(`schedule:${provider}:${normalizedKey(timezone)}`, FIVE_MINUTES, () =>
      this.call('provider_schedule', { provider, timezone }));

  readonly loadShow = (
    page: string,
    timezone: string,
    anilistId?: number,
    includeMetadata = true
  ): Promise<ShowDetails> => {
    const key = [
      'show', normalizedKey(page), normalizedKey(timezone),
      anilistId ?? 'none', includeMetadata ? 'metadata' : 'provider'
    ].join(':');
    return this.pool.request(key, FIVE_MINUTES, () =>
      this.call('provider_show', { page, timezone, anilistId, includeMetadata }));
  };
}

function titleLoaders(client: Client) {
  const { loadMedia, loadPopular, loadSeasons, loadTitle } = client;
  return { loadMedia, loadPopular, loadSeasons, loadTitle };
}

function loaders(client: Client) {
  return {
    ...titleLoaders(client),
    loadSeriesLinks: client.loadSeriesLinks,
    searchReleases: client.searchReleases,
    loadPack: client.loadPack,
    loadSearch: client.loadSearch,
    loadSeason: client.loadSeason,
    loadRecommendations: client.loadRecommendations,
    loadIndex: client.loadIndex,
    loadSchedule: client.loadSchedule,
    loadShow: client.loadShow,
    clearProviders: client.clearProviders
  };
}

export type CatalogClient = ReturnType<typeof loaders>;

export function createCatalogClient(
  call: BackendCall = callBackend,
  options: CatalogClientOptions = {}
): CatalogClient {
  return loaders(new Client(call, options));
}
