import type { LoadProviderIndex, LoadProviderSchedule, LoadSeasonCatalog } from '$lib/catalog/season.svelte';
import type { CatalogMedia, DayName, ScheduleShow, ShowDetails } from '$lib/catalog/types';
import type { DiscoveryVerdict, LibraryEntry } from '$lib/library/types';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { PlaybackQuality } from '$lib/settings/types';
import type { TrailerPlaybackRequest } from '$lib/player/trailers/request';
import type { LoadSeriesLinks } from '$lib/catalog/series';

export type MarkSeriesWatched = (
  details: ShowDetails, show: ScheduleShow, day?: DayName
) => void;

export interface SourceSetup {
  kind: 'add' | 'choose';
  open: () => void;
}

export interface CatalogDetailsActions {
  loadSeriesLinks: LoadSeriesLinks;
  loadShow: (
    slug: string, timezone: string, anilistId?: number, includeMetadata?: boolean,
    listing?: { media: CatalogMedia; source?: string }
  ) => Promise<ShowDetails>;
  onPlay: (request: EpisodePlaybackRequest) => Promise<void>;
  onPlayTrailer: (request: TrailerPlaybackRequest) => void | Promise<void>;
  libraryEntries: LibraryEntry[];
  onToggleLibrary: (details: ShowDetails, show: ScheduleShow, day?: DayName) => void;
  onSetDiscoveryVerdict: (details: ShowDetails, show: ScheduleShow, day: DayName | undefined, verdict?: DiscoveryVerdict) => void;
  onToggleWatched: (slug: string, episode: string) => void;
  onMarkSeriesWatched: MarkSeriesWatched;
  onShowLoaded: (details: ShowDetails, show: ScheduleShow, day?: DayName) => void;
  preferredQuality: PlaybackQuality;
  sourceSetup?: SourceSetup;
  openSlug?: string;
  onOpenConsumed?: () => void;
}

export interface SeasonSources {
  loadSeason: LoadSeasonCatalog;
  loadIndex: LoadProviderIndex;
  loadSchedule: LoadProviderSchedule;
}
