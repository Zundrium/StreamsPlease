import { Generation } from '$lib/async/generation';
import { errorMessage } from '$lib/shared/errors';
import { loadProviderMappings, matchArchiveSeason, searchArchive } from '$lib/catalog/matching';
import { additionalPackSearch, hasReleaseEpisodes } from '$lib/torrent/release-search';
import { releaseSeries } from '$lib/torrent/providers';
import type { CatalogMedia, ArchiveIndex, TitleCategory } from '$lib/catalog/types';
import type { ReleaseSource, SearchRelease, TorrentProviderId } from '$lib/torrent/types';
import { validSearchQuery, type CatalogProvenance, type CatalogSearchResponse } from '$lib/catalog/providers';

type SearchLoader = (query: string, category: TitleCategory) => Promise<CatalogSearchResponse>;
type ArchiveLoader = (category: TitleCategory) => Promise<ArchiveIndex>;
type ReleaseSources = (category: TitleCategory) => readonly ReleaseSource[];
type ReleaseFailure = Pick<ReleaseSource, 'id' | 'label'> & { message: string };
type PackSearch = NonNullable<ReturnType<typeof additionalPackSearch>>;

class CatalogSearch {
  query = $state('');
  category = $state<TitleCategory>('anime');
  results = $state<CatalogMedia[]>([]);
  provenance = $state<CatalogProvenance | undefined>();
  cacheWarning = $state('');
  providerIndex = $state<ArchiveIndex | null>(null);
  animeLoading = $state(false);
  providerLoading = $state(false);
  searchError = $state('');
  providerError = $state('');
  releasesLoading = $state(false);
  releaseFailures = $state.raw<ReleaseFailure[]>([]);
  private releases = $state.raw<Record<TorrentProviderId, SearchRelease[]>>({});
  private readonly generation = new Generation();
  private disposed = false;
  private readonly loadSearch: SearchLoader;
  private readonly loadIndex: ArchiveLoader;
  private readonly releaseSources: ReleaseSources;

  constructor(loadSearch: SearchLoader, loadIndex: ArchiveLoader, releaseSources: ReleaseSources) {
    this.loadSearch = loadSearch;
    this.loadIndex = loadIndex;
    this.releaseSources = releaseSources;
  }

  readonly verifiedResults = $derived.by(() => {
    const mappings = this.category === 'anime' ? loadProviderMappings() : {};
    const matches = matchArchiveSeason(this.results, this.providerIndex?.shows ?? [], mappings);
    return this.results.map((anime) => ({ anime, match: matches.get(anime.id), sources: this.sourcesFor(anime) }));
  });

  private sourcesFor(anime: CatalogMedia): TorrentProviderId[] {
    const series = releaseSeries(anime);
    return Object.keys(this.releases).filter((id) => hasReleaseEpisodes(series, this.releases[id]));
  }

  readonly archiveResults = $derived(searchArchive(this.query, this.providerIndex?.shows ?? []));

  readonly search = async (value: string): Promise<void> => {
    if (this.disposed) return;
    this.clear();
    const term = value.trim();
    this.query = term;
    if (!validSearchQuery(term)) {
      this.searchError = 'Enter between 2 and 160 characters.';
      return;
    }
    const token = this.generation.current;
    const sources = this.releaseSources(this.category);
    await this.loadSources(term, token, sources);
    if (this.generation.isCurrent(token)) await this.searchPacks(term, token, sources);
  };

  private async loadSources(term: string, token: number, sources: readonly ReleaseSource[]): Promise<void> {
    this.animeLoading = true;
    this.providerLoading = true;
    this.releasesLoading = sources.length > 0;
    await Promise.all([
      this.loadAnime(term, token),
      this.loadArchive(token),
      this.loadReleases(term, token, sources)
    ]);
  }

  private loadAnime(term: string, token: number): Promise<void> {
    return Promise.resolve().then(() => this.loadSearch(term, this.category)).then(
      (value) => {
        if (!this.generation.isCurrent(token)) return;
        this.results = value.results;
        this.provenance = value.provenance;
        this.cacheWarning = value.cacheWarning ?? '';
      },
      (reason: unknown) => { if (this.generation.isCurrent(token)) this.searchError = errorMessage(reason); }
    ).finally(() => { if (this.generation.isCurrent(token)) this.animeLoading = false; });
  }

  private loadArchive(token: number): Promise<void> {
    return Promise.resolve().then(() => this.loadIndex(this.category)).then(
      (value) => { if (this.generation.isCurrent(token)) this.providerIndex = value; },
      (reason: unknown) => { if (this.generation.isCurrent(token)) this.providerError = errorMessage(reason); }
    ).finally(() => { if (this.generation.isCurrent(token)) this.providerLoading = false; });
  }

  private async loadReleases(term: string, token: number, sources: readonly ReleaseSource[]): Promise<void> {
    await Promise.all(sources.map((source) => this.loadFrom(source, term, token)));
    if (this.generation.isCurrent(token)) this.releasesLoading = false;
  }

  private loadFrom(source: ReleaseSource, term: string, token: number): Promise<void> {
    return Promise.resolve().then(() => source.load(term)).then(
      (value) => { if (this.generation.isCurrent(token)) this.addReleases(source, value); },
      (reason: unknown) => { if (this.generation.isCurrent(token)) this.addFailure(source, reason); }
    );
  }

  private addReleases({ id }: ReleaseSource, releases: SearchRelease[]): void {
    this.releases = { ...this.releases, [id]: [...this.releases[id] ?? [], ...releases] };
  }

  private addFailure({ id, label }: ReleaseSource, reason: unknown): void {
    this.releaseFailures = [...this.releaseFailures, { id, label, message: errorMessage(reason) }];
  }

  private async searchPacks(term: string, token: number, sources: readonly ReleaseSource[]): Promise<void> {
    const series = this.results.map(releaseSeries);
    await Promise.all(sources.map(async (source) => {
      const extra = additionalPackSearch(term, series, this.releases[source.id] ?? []);
      if (extra) await this.searchMissingPacks(extra, token, source);
    }));
    if (this.generation.isCurrent(token)) this.releasesLoading = false;
  }

  private async searchMissingPacks(extra: PackSearch, token: number, source: ReleaseSource): Promise<void> {
    this.releasesLoading = true;
    try {
      await this.appendPacks(extra, token, source);
    } catch (reason) {
      if (this.generation.isCurrent(token)) this.addFailure(source, reason);
    }
  }

  private async appendPacks(extra: PackSearch, token: number, source: ReleaseSource): Promise<void> {
    for (const query of extra.queries) {
      const packs = await source.load(query);
      if (!this.generation.isCurrent(token)) return;
      if (hasReleaseEpisodes(extra.series, packs)) return this.addReleases(source, packs);
    }
  }

  readonly choose = async (category: TitleCategory): Promise<void> => {
    if (category === this.category) return;
    const { query } = this;
    this.clear();
    this.category = category;
    if (query) await this.search(query);
  };

  readonly clear = (): void => {
    this.generation.next();
    this.query = '';
    this.results = [];
    this.provenance = undefined;
    this.cacheWarning = '';
    this.searchError = '';
    this.providerError = '';
    this.releases = {};
    this.releasesLoading = false;
    this.releaseFailures = [];
    this.providerIndex = null;
    this.animeLoading = false;
    this.providerLoading = false;
  };

  readonly dispose = (): void => {
    this.disposed = true;
    this.generation.next();
  };
}

export function createCatalogSearch(
  loadSearch: SearchLoader,
  loadIndex: ArchiveLoader,
  releaseSources: ReleaseSources = () => []
): Readonly<CatalogSearch> {
  return new CatalogSearch(loadSearch, loadIndex, releaseSources);
}
