import type {
  CatalogMedia, DayName, DiscoveryVerdict, EpisodePlaybackRequest, LibraryEntry, PlaybackQuality,
  SubsPleaseScheduleShow, SubsPleaseShowResponse, TrailerPlaybackRequest
} from '$lib/types';
import type { LoadSeriesLinks } from '$lib/catalog/series';

export type MarkSeriesWatched = (
  details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day?: DayName
) => void;

export interface CatalogDetailsActions {
  loadSeriesLinks: LoadSeriesLinks;
  loadShow: (
    slug: string, timezone: string, anilistId?: number, includeMetadata?: boolean,
    listing?: { media: CatalogMedia; source?: string }
  ) => Promise<SubsPleaseShowResponse>;
  onPlay: (request: EpisodePlaybackRequest) => Promise<void>;
  onPlayTrailer: (request: TrailerPlaybackRequest) => void | Promise<void>;
  libraryEntries: LibraryEntry[];
  onToggleLibrary: (details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day?: DayName) => void;
  onSetDiscoveryVerdict: (details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day: DayName | undefined, verdict?: DiscoveryVerdict) => void;
  onToggleWatched: (slug: string, episode: string) => void;
  onMarkSeriesWatched: MarkSeriesWatched;
  onShowLoaded: (details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day?: DayName) => void;
  preferredQuality: PlaybackQuality;
  openSlug?: string;
  onOpenConsumed?: () => void;
}
