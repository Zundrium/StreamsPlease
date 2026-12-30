import { Generation } from '$lib/async/generation';
import { CONFIRMED_MATCH_CONFIDENCE, loadProviderMappings, matchArchiveSeason } from '$lib/catalog/matching';
import { currentSeason, shiftSeason } from '$lib/catalog/presentation';
import { errorMessage } from '$lib/shared/errors';
import { scheduledProvider } from '$lib/catalog/media';
import { catalogPage } from '$lib/torrent/providers';
import type {
  AnimeSeason,
  AniListSeasonResponse,
  AniListSeasonShow,
  DayName,
  ArchiveIndex,
  ArchiveShow,
  ScheduleResponse,
  ScheduleShow
} from '$lib/catalog/types';

export type LoadSeasonCatalog = (
  season: AnimeSeason,
  year: number
) => Promise<AniListSeasonResponse>;
export type LoadProviderIndex = () => Promise<ArchiveIndex>;
export type LoadProviderSchedule = (
  timezone: string
) => Promise<ScheduleResponse>;

export interface SeasonCatalogMatch {
  anime: AniListSeasonShow;
  provider: ArchiveShow;
  confidence: number;
  schedule?: ScheduleShow;
  day?: DayName;
}

export interface SeasonTitle {
  anime: AniListSeasonShow;
  page: string;
  match?: SeasonCatalogMatch;
}

interface SeasonCatalogOptions {
  loadSeason: LoadSeasonCatalog;
  loadIndex: LoadProviderIndex;
  loadSchedule: LoadProviderSchedule;
  timezone: string;
  initialSeason?: { season: AnimeSeason; year: number };
}

class SeasonResource<T> {
  value = $state<T | null>(null);
  loading = $state(true);
  error = $state('');
  private readonly generation = new Generation();
  private pending: Promise<T | null> | null = null;
  private disposed = false;

  refresh(load: () => Promise<T>, clear = false): Promise<T | null> {
    if (this.disposed) return Promise.resolve(null);
    if (this.pending) return this.pending;
    if (clear) this.value = null;
    this.error = '';
    this.loading = true;
    const promise = this.run(load, this.generation.next());
    this.pending = promise;
    void promise.finally(() => {
      if (this.pending === promise) this.pending = null;
    });
    return promise;
  }

  private async run(load: () => Promise<T>, token: number): Promise<T | null> {
    try {
      const result = await load();
      if (!this.generation.isCurrent(token)) return null;
      this.value = result;
      return result;
    } catch (reason) {
      if (this.generation.isCurrent(token)) this.error = errorMessage(reason);
      return null;
    } finally {
      if (this.generation.isCurrent(token)) this.loading = false;
    }
  }

  invalidate(): void {
    this.generation.next();
    this.pending = null;
  }

  dispose(): void {
    this.disposed = true;
    this.invalidate();
  }
}

function confirmedMatches(catalog: AniListSeasonResponse | null, index: ArchiveIndex | null) {
  if (!catalog || !index) return [];
  const matches = matchArchiveSeason(catalog.shows, index.shows, loadProviderMappings());
  return catalog.shows.flatMap((anime) => {
    const match = matches.get(anime.id);
    return match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE ? [{ anime, match }] : [];
  });
}

class SeasonCatalog {
  private current = $state(currentSeason());
  private readonly options: SeasonCatalogOptions;
  private readonly seasons = new SeasonResource<AniListSeasonResponse>();
  private readonly archive = new SeasonResource<ArchiveIndex>();
  private readonly scheduleData = new SeasonResource<ScheduleResponse>();
  private disposed = false;

  constructor(options: SeasonCatalogOptions) {
    this.options = { ...options };
    if (options.initialSeason) this.current = { ...options.initialSeason };
  }

  get season() { return this.current.season; }
  get year() { return this.current.year; }
  get catalog() { return this.seasons.value; }
  get providerIndex() { return this.archive.value; }
  get schedule() { return this.scheduleData.value; }
  get catalogLoading() { return this.seasons.loading; }
  get providerLoading() { return this.archive.loading; }
  get scheduleLoading() { return this.scheduleData.loading; }
  get catalogError() { return this.seasons.error; }
  get providerError() { return this.archive.error; }
  get scheduleError() { return this.scheduleData.error; }

  private readonly confirmed = $derived(confirmedMatches(this.catalog, this.providerIndex));

  readonly seasonMatches = $derived.by((): SeasonCatalogMatch[] =>
    this.confirmed.map(({ anime, match }) => {
      const scheduled = scheduledProvider(match.provider.page, this.schedule);
      return {
        anime,
        provider: match.provider,
        confidence: match.confidence,
        schedule: scheduled?.show,
        day: anime.status && anime.status !== 'RELEASING' ? undefined : scheduled?.day
      };
    })
  );

  readonly seasonTitles = $derived.by((): SeasonTitle[] => {
    const confirmed = new Map(this.seasonMatches.map((item) => [item.anime.id, item]));
    return (this.catalog?.shows ?? []).map((anime) => {
      const match = confirmed.get(anime.id);
      return { anime, match, page: match?.provider.page ?? catalogPage(anime.id) };
    });
  });

  readonly refreshSeason = () => {
    const { season, year } = this;
    return this.seasons.refresh(() => this.options.loadSeason(season, year), true);
  };

  readonly refreshProvider = () => this.archive.refresh(this.options.loadIndex);

  readonly refreshSchedule = () => this.scheduleData.refresh(() => this.options.loadSchedule(this.options.timezone));

  readonly load = async (): Promise<void> => {
    await Promise.all([this.refreshSeason(), this.refreshProvider(), this.refreshSchedule()]);
  };

  readonly selectSeason = (nextSeason: AnimeSeason, nextYear: number): void => {
    if (this.disposed || (nextSeason === this.season && nextYear === this.year)) return;
    this.seasons.invalidate();
    this.current = { season: nextSeason, year: nextYear };
    void this.refreshSeason();
  };

  readonly moveSeason = (amount: number): void => {
    const next = shiftSeason(this.season, this.year, amount);
    this.selectSeason(next.season, next.year);
  };

  readonly dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    this.seasons.dispose();
    this.archive.dispose();
    this.scheduleData.dispose();
  };
}

export function createSeasonCatalog(options: SeasonCatalogOptions): Readonly<SeasonCatalog> {
  return new SeasonCatalog(options);
}
