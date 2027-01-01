import type { CatalogClient } from '$lib/catalog/client';
import { titlePage } from '$lib/catalog/normalize';
import { animeTitles } from '$lib/catalog/matching';
import { preferredTitle } from '$lib/catalog/presentation';
import type { HdrFormat } from '$lib/player/hdr';
import { generalSearch } from '$lib/torrent/releases/general';
import { archiveReleases } from '$lib/torrent/archive';
import { loadArchiveIndex, loadArchiveSchedule } from '$lib/torrent/archives';
import { episodeKey, mergeEpisodes } from '$lib/torrent/episode-merge';
import { pageOwner, supports } from '$lib/torrent/page-owner';
import type { ReleaseSeries } from '$lib/torrent/release-search';
import { catalogPageId, ShowLookup, type Listing } from '$lib/torrent/show-lookup';
import type { CatalogMedia, ShowDetails, TitleCategory } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';
import type { ConfiguredProvider, ProviderCapability, ReleaseSource, SearchRelease, TorrentProviderId } from '$lib/torrent/types';

export { catalogPageId, mergeEpisodes };

type Sources = Pick<CatalogClient, 'loadSearch' | 'loadMedia' | 'loadTitle' | 'loadIndex' | 'loadShow' | 'searchReleases' | 'loadSchedule'>
  & Partial<Pick<CatalogClient, 'loadPack'>>;

type Providers = () => readonly ConfiguredProvider[];

interface ProviderOptions {
  hdrFormats?: () => Promise<readonly HdrFormat[]>;
  library?: () => readonly LibraryEntry[];
  configured?: Providers;
  ready?: () => Promise<void>;
}

export function catalogPage(id: number): string {
  return `anilist-${id}`;
}

export function mediaPage(media: CatalogMedia): string {
  return media.page ?? catalogPage(media.id);
}

export function mediaAnilistId(media: CatalogMedia): number | undefined {
  return media.page ? undefined : media.id;
}

export function releaseSeries(media: CatalogMedia): ReleaseSeries {
  return {
    title: preferredTitle(media), aliases: animeTitles(media), episodes: media.episodes,
    format: media.format, year: media.seasonYear, status: media.status
  };
}

export class ProviderCatalog {
  readonly hdrFormats: () => Promise<readonly HdrFormat[]>;
  readonly client: Sources;
  readonly enabled: Providers;
  readonly library: () => readonly LibraryEntry[];
  private readonly configured: Providers;
  private readonly ready: () => Promise<void>;
  readonly recent = new Map<string, Listing & { query: string }>();

  constructor(client: Sources, enabled: Providers, options: ProviderOptions) {
    this.client = client;
    this.hdrFormats = () => options.hdrFormats?.().catch(() => []) ?? Promise.resolve([]);
    this.enabled = enabled;
    this.library = options.library ?? (() => []);
    this.configured = options.configured ?? enabled;
    this.ready = options.ready ?? (() => Promise.resolve());
  }

  allows(id: TorrentProviderId, capability: ProviderCapability): boolean {
    return this.enabled().some((provider) => provider.id === id && supports(provider, capability));
  }

  owner(page: string): ConfiguredProvider | undefined {
    return pageOwner(page, this.configured());
  }

  category(page: string): TitleCategory {
    return titlePage(page) ? 'general' : this.owner(page)?.category ?? 'anime';
  }

  private capable(capability: ProviderCapability, category: TitleCategory = 'anime'): ConfiguredProvider[] {
    return this.enabled().filter((provider) => provider.category === category && supports(provider, capability));
  }

  readonly rememberMedia = (media: CatalogMedia, source?: string, query = preferredTitle(media)): void => {
    const page = mediaPage(media);
    this.recent.delete(page);
    this.recent.set(page, { media, query, source });
    if (this.recent.size > 100) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
  };

  readonly loadSearch = async (query: string, category?: TitleCategory) => {
    const response = await this.client.loadSearch(query, category);
    for (const media of response.results) this.rememberMedia(media, response.provenance?.label, query);
    return response;
  };

  readonly loadIndex = async (category?: TitleCategory) => {
    await this.ready();
    return loadArchiveIndex(this.capable('archive', category), this.client.loadIndex);
  };

  readonly loadSchedule = async (timezone: string) => {
    await this.ready();
    return loadArchiveSchedule(this.capable('schedule'), timezone, this.client.loadSchedule);
  };

  readonly releaseSources = (category?: TitleCategory): ReleaseSource[] =>
    this.capable('search', category).map(({ id, label }) => {
      const load = (query: string) => this.searchReleases(id, query);
      if (category !== 'general') return { id, label, load };
      return { id, label, load: async query => generalSearch(load, await this.hdrFormats(), () => undefined).all(query) };
    });

  readonly searchReleases = async (provider: TorrentProviderId, query: string): Promise<SearchRelease[]> =>
    this.allows(provider, 'search') ? this.client.searchReleases(provider, query) : [];

  packInspector(provider: TorrentProviderId) {
    const inspect = this.client.loadPack;
    if (!inspect || !this.allows(provider, 'torrentFile')) return undefined;
    return (id: string, hash: string) =>
      this.allows(provider, 'torrentFile') ? inspect(provider, id, hash) : Promise.resolve([]);
  }

  readonly loadShow = async (
    slug: string, timezone: string, anilistId?: number, includeMetadata = true, listing?: Listing
  ): Promise<ShowDetails> => {
    await this.ready();
    return new ShowLookup(this, { slug, timezone, anilistId, includeMetadata, listing }).load();
  };

  readonly refreshLibraryShow = async (entry: LibraryEntry, timezone: string) => {
    await this.ready();
    const provider = this.owner(entry.slug);
    if (!provider || !this.allows(provider.id, 'archive')) return;
    const show = await this.client.loadShow(entry.slug, timezone, entry.anilistId, false);
    const episode = mergeEpisodes([provider.id], { [provider.id]: archiveReleases(show) },
      [...entry.availableEpisodes, ...entry.watchedEpisodes]);
    if (!Object.keys(episode).length || entry.availableEpisodes.some((number) => !episode[episodeKey(number)])) return;
    return { ...show, provider: provider.id, episode };
  };
}

export function createTorrentProviders(client: Sources, enabled: Providers, options: ProviderOptions = {}) {
  const catalog = new ProviderCatalog(client, enabled, options);
  const { rememberMedia, loadSearch, loadIndex, loadSchedule, releaseSources, loadShow, refreshLibraryShow } = catalog;
  return { rememberMedia, loadSearch, loadIndex, loadSchedule, releaseSources, loadShow, refreshLibraryShow };
}
