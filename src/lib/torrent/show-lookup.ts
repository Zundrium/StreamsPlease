import { animeTitles, CONFIRMED_MATCH_CONFIDENCE, matchArchiveShow } from '$lib/catalog/matching';
import { titlePage } from '$lib/catalog/normalize';
import { mergeRecommendationDetails } from '$lib/discovery/recommendations';
import { errorMessage } from '$lib/shared/errors';
import type { HdrFormat } from '$lib/player/hdr';
import { generalArchive, generalSearch } from '$lib/torrent/releases/general';
import { complete, mergeEpisodes, type Episodes, type EpisodeSources } from '$lib/torrent/episode-merge';
import { findReleaseEpisodes, type ReleaseSeries } from '$lib/torrent/release-search';
import { archiveReleases } from '$lib/torrent/archive';
import type { AniListMatchableMedia, CatalogMedia, EpisodeRelease, ShowDetails } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';
import type { ProviderCatalog } from '$lib/torrent/providers';
import type { ConfiguredProvider, ProviderCapability, SearchRelease } from '$lib/torrent/types';

export type Listing = { media: CatalogMedia; source?: string };
type ShowRequest = {
  slug: string;
  timezone: string;
  anilistId?: number;
  includeMetadata: boolean;
  listing?: Listing;
};

export function catalogPageId(page: string): number | undefined {
  const match = /^anilist-([1-9]\d{0,9})$/.exec(page);
  if (!match) return undefined;
  const id = Number(match[1]);
  return id <= 2_147_483_647 ? id : undefined;
}

function savedDetails(slug: string, entry?: LibraryEntry): ShowDetails {
  return {
    slug, title: entry?.title ?? '', image_url: entry?.imageUrl ?? '', synopsis: entry?.synopsis ?? '',
    banner_image_url: entry?.bannerImageUrl, genres: entry?.genres, year: entry?.year,
    average_score: entry?.averageScore, trailer: entry?.trailer, metadata_id: entry?.anilistId,
    mal_id: entry?.malId, episode_count: entry?.episodeCount, episode: {}, batch: {}
  };
}

function previousLabels(entry?: LibraryEntry): string[] {
  if (!entry) return [];
  const labels = [...entry.availableEpisodes, ...entry.watchedEpisodes];
  if (entry.resumePoint) labels.push(entry.resumePoint.episode);
  return labels;
}

function showId(pageId?: number, anilistId?: number): number | undefined {
  if (pageId && anilistId && anilistId !== pageId) throw new Error('This series has a different AniList ID.');
  return anilistId ?? pageId;
}

export class ShowLookup {
  private readonly catalog: ProviderCatalog;
  private readonly request: ShowRequest;
  private readonly order: readonly ConfiguredProvider[];
  private readonly owner?: ConfiguredProvider;
  private readonly pageId?: number;
  private readonly title: boolean;
  private readonly id?: number;
  private readonly entry?: LibraryEntry;
  private readonly previous: string[];
  private searchQuery?: string;
  private readonly warnings: string[] = [];
  private readonly sources: EpisodeSources = {};
  private readonly hdrSources: EpisodeSources = {};
  private formats: readonly HdrFormat[] = [];
  private hdr: Episodes = {};
  private readonly adapters = {
    archive: (provider: ConfiguredProvider) => this.archiveReleases(provider),
    search: (provider: ConfiguredProvider) => this.indexedReleases(provider)
  } satisfies Partial<Record<ProviderCapability, (provider: ConfiguredProvider) => Promise<EpisodeRelease[]>>>;
  private media?: CatalogMedia;
  private source?: string;
  private mediaRequest?: Promise<CatalogMedia>;
  private details?: ShowDetails;
  private episode: Episodes = {};

  constructor(catalog: ProviderCatalog, request: ShowRequest) {
    this.catalog = catalog;
    this.request = request;
    const { slug, anilistId, listing } = request;
    const category = catalog.category(slug);
    this.order = catalog.enabled().filter((provider) => provider.category === category);
    this.owner = catalog.owner(slug);
    this.title = titlePage(slug) !== undefined;
    this.pageId = catalogPageId(slug);
    this.id = this.title ? undefined : showId(this.pageId, anilistId);
    this.entry = catalog.library().find((item) => this.id ? item.anilistId === this.id : item.slug === slug);
    this.previous = previousLabels(this.entry);
    this.useRecent(listing);
  }

  private useRecent(listing?: Listing): void {
    const page = this.id ? `anilist-${this.id}` : this.request.slug;
    const search = this.catalog.recent.get(page);
    this.searchQuery = search?.query;
    const listed = listing && (this.title ? listing.media.page === page : listing.media.id === this.id);
    this.useListing(listed ? listing : search);
  }

  private loadMedia(): Promise<CatalogMedia> {
    const { client } = this.catalog;
    return this.id ? client.loadMedia(this.id) : client.loadTitle(this.request.slug);
  }

  private merge(details: ShowDetails, media: CatalogMedia): ShowDetails {
    const merged = mergeRecommendationDetails(details, media, this.source);
    return this.title ? { ...merged, slug: this.request.slug, metadata_id: undefined } : merged;
  }

  private useListing(listing?: Listing): void {
    this.media = listing?.media;
    this.source = listing?.source;
  }

  private async catalogDetails(): Promise<ShowDetails> {
    if (this.details) return this.details;
    if ((this.id || this.title) && (this.request.includeMetadata || (!this.entry && !this.media))) {
      try {
        this.mediaRequest ??= this.loadMedia();
        this.useListing({ media: await this.mediaRequest, source: this.title ? 'Cinemeta' : 'AniList' });
      } catch (reason) {
        if (!this.media && !this.entry) throw reason;
      }
    }
    const fallback = savedDetails(this.request.slug, this.entry);
    this.details = this.media ? this.merge(fallback, this.media) : fallback;
    return this.details;
  }

  private async identity(): Promise<AniListMatchableMedia> {
    if (this.media) return this.media;
    const details = await this.catalogDetails();
    if (this.media) return this.media;
    const title = { userPreferred: this.entry?.title ?? details.title, romaji: details.archive_title };
    return { id: this.id ?? details.metadata_id ?? 0, title };
  }

  private async archivePage(provider: ConfiguredProvider): Promise<string | undefined> {
    if (this.owner?.id === provider.id) return this.request.slug;
    const identity = await this.identity();
    const { shows } = await this.catalog.client.loadIndex(provider.id);
    const listed = shows.map((show) => ({ ...show, provider: provider.id }));
    const match = matchArchiveShow(identity, listed, this.title ? {} : undefined);
    if (match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE) return match.provider.page;
  }

  private useArchive(archive: ShowDetails, provider: ConfiguredProvider): void {
    if (this.details?.provider && this.owner?.id !== provider.id) return;
    const slug = this.title ? this.request.slug : archive.slug;
    const details = { ...archive, slug, provider: provider.id };
    this.details = this.request.includeMetadata && !archive.metadata_id && this.media
      ? this.merge(details, this.media)
      : details;
  }

  private async archiveReleases(provider: ConfiguredProvider) {
    const page = await this.archivePage(provider);
    if (page === undefined || !this.catalog.allows(provider.id, 'archive')) return [];
    const { timezone } = this.request;
    const includeMetadata = this.request.includeMetadata && provider.category === 'anime';
    const archive = await this.catalog.client.loadShow(page, timezone, this.id, includeMetadata);
    const known = this.id ?? (this.details?.provider && this.details.metadata_id);
    if (known && archive.metadata_id && archive.metadata_id !== known) {
      throw new Error(`${provider.label} matched a different series.`);
    }
    this.useArchive(archive, provider);
    return this.archiveDownloads(archive, provider);
  }

  private archiveDownloads(archive: ShowDetails, provider: ConfiguredProvider) {
    const releases = archiveReleases(archive);
    if (provider.category !== 'general') return releases;
    const { hdr, standard } = generalArchive(releases, this.formats);
    this.addHdr(provider, hdr);
    return standard;
  }

  private episodeCount() {
    return this.details?.episode_count ?? this.media?.episodes ?? this.entry?.episodeCount;
  }

  private series(show: ShowDetails): ReleaseSeries {
    return {
      title: show.title,
      aliases: [...(this.media ? animeTitles(this.media) : []), show.archive_title ?? ''],
      episodes: this.episodeCount(),
      format: show.format ?? this.media?.format,
      year: show.year ?? this.media?.seasonYear,
      status: show.status ?? this.media?.status
    };
  }

  private find(show: ShowDetails, provider: ConfiguredProvider, load: (query: string) => Promise<SearchRelease[]>) {
    const alternatives = [show.archive_title, this.media?.title.romaji, this.searchQuery];
    return findReleaseEpisodes(
      load,
      this.series(show),
      alternatives,
      (reason) => this.warnings.push(errorMessage(reason)),
      this.catalog.packInspector(provider.id)
    );
  }

  private async indexedReleases(provider: ConfiguredProvider) {
    const show = await this.catalogDetails();
    if (!show.title) return [];
    const load = (term: string) => this.catalog.searchReleases(provider.id, term);
    if (provider.category !== 'general') return this.find(show, provider, load);
    const formats = complete(this.hdr, this.episodeCount()) ? [] : this.formats;
    const warn = (reason: unknown) => this.warnings.push(errorMessage(reason));
    const search = generalSearch(load, formats, warn);
    if (formats.length) {
      const hdr = await this.find(show, provider, search.hdr).catch(reason => { warn(reason); return []; });
      this.addHdr(provider, hdr);
    }
    return this.find(show, provider, search.standard);
  }

  private addHdr(provider: ConfiguredProvider, releases: EpisodeRelease[]) {
    this.hdrSources[provider.id] = [...this.hdrSources[provider.id] ?? [], ...releases];
    this.hdr = this.mergeSources(this.hdrSources);
  }

  private mergeSources(sources: EpisodeSources, skipUnseeded = false) {
    return mergeEpisodes(this.order.map(({ id }) => id), sources, this.previous, skipUnseeded);
  }

  private lookupOrder(): readonly ConfiguredProvider[] {
    if (this.id || this.entry) return this.order;
    const owner = this.order.filter(({ id }) => id === this.owner?.id);
    return [...owner, ...this.order.filter((provider) => !owner.includes(provider))];
  }

  private async loadFrom(provider: ConfiguredProvider): Promise<void> {
    for (const capability of ['archive', 'search'] as const) {
      if (!this.catalog.allows(provider.id, capability)) continue;
      try {
        const releases = await this.adapters[capability](provider);
        this.sources[provider.id] = [...this.sources[provider.id] ?? [], ...releases];
        this.episode = this.mergeSources(this.sources, this.formats.length > 0);
      } catch (reason) {
        this.warnings.push(errorMessage(reason));
      }
      if (this.settled([provider])) return;
    }
  }

  private settled(checked: readonly ConfiguredProvider[]): boolean {
    return this.order.slice(0, checked.length).every((provider) => checked.includes(provider))
      && complete(this.episode, this.episodeCount())
      && (!this.formats.length || complete(this.hdr, this.episodeCount()));
  }

  private async loadReleases(): Promise<void> {
    if (this.order.some(provider => provider.category === 'general')) this.formats = await this.catalog.hdrFormats();
    const checked: ConfiguredProvider[] = [];
    for (const provider of this.lookupOrder()) {
      await this.loadFrom(provider);
      checked.push(provider);
      if (this.settled(checked)) break;
    }
    if (!this.formats.length) return;
    this.episode = { ...this.mergeSources(this.sources), ...this.episode };
    for (const [key, episode] of Object.entries(this.hdr)) {
      this.episode[key] = { ...episode, hdr: true, standard: this.episode[key]?.downloads };
    }
  }

  async load(): Promise<ShowDetails> {
    await this.loadReleases();
    const show = await this.catalogDetails();
    if (!show.title) throw new Error(this.warnings[0] ?? 'No series details are available.');
    return { ...show, episode: this.episode, providerWarnings: [...new Set(this.warnings)] };
  }
}
