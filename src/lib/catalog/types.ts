import type { TorrentProviderId, TorrentSource } from '$lib/torrent/types';

export const DAY_ORDER = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday'
] as const;

export type DayName = (typeof DAY_ORDER)[number];

export const SEASON_ORDER = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;
export type AnimeSeason = (typeof SEASON_ORDER)[number];

export type TitleCategory = 'anime' | 'general';

export interface ScheduleShow {
  title: string;
  page: string;
  image_url: string;
  time: string;
  anilist_id?: number;
  provider?: TorrentProviderId;
}

export interface ScheduleResponse {
  tz: string;
  schedule: Partial<Record<DayName, ScheduleShow[]>>;
}

export interface AniListDate {
  year?: number;
  month?: number;
  day?: number;
}

export interface AniListMediaTitle {
  romaji?: string;
  english?: string;
  native?: string;
  userPreferred?: string;
}

export interface AniListStreamingEpisode {
  title?: string;
  thumbnail?: string;
  site?: string;
}

export interface AniListAiringEpisode {
  episode: number;
  airingAt: number;
  timeUntilAiring?: number;
}

export interface AniListMediaTag {
  id: number;
  name: string;
  rank?: number;
  isGeneralSpoiler?: boolean;
  isMediaSpoiler?: boolean;
}

export interface AniListStudio {
  id: number;
  name: string;
  isAnimationStudio?: boolean;
  siteUrl?: string;
}

export interface AniListMatchableMedia {
  id: number;
  title: AniListMediaTitle;
  synonyms?: string[];
}

export interface CatalogMedia extends AniListMatchableMedia {
  page?: string;
  idMal?: number;
  description?: string;
  trailer?: {
    id: string;
    site: string;
    thumbnail?: string;
  };
  coverImage?: {
    extraLarge?: string;
    large?: string;
    color?: string;
  };
  bannerImage?: string;
  genres?: string[];
  season?: AnimeSeason;
  seasonYear?: number;
  startDate?: AniListDate;
  endDate?: AniListDate;
  format?: string;
  status?: string;
  episodes?: number;
  duration?: number;
  averageScore?: number;
  popularity?: number;
  siteUrl?: string;
  nextAiringEpisode?: {
    episode: number;
    airingAt: number;
    timeUntilAiring: number;
  };
  relations?: {
    edges?: AniListRelationEdge[];
  };
}

export type AniListSearchResult = CatalogMedia;

export interface AniListRelationNode extends AniListMatchableMedia {
  idMal?: number;
  type?: string;
  format?: string;
  status?: string;
  episodes?: number;
  season?: AnimeSeason;
  seasonYear?: number;
  startDate?: AniListDate;
  coverImage?: {
    extraLarge?: string;
    large?: string;
    color?: string;
  };
  siteUrl?: string;
}

export interface AniListRelationEdge {
  relationType?: string;
  node?: AniListRelationNode;
}

export interface SeriesLinks {
  id: number;
  edges: Array<{ relationType: 'PREQUEL' | 'SEQUEL'; node: AniListRelationNode }>;
}

export interface CatalogSeasonMedia extends CatalogMedia {
  season: AnimeSeason;
  seasonYear: number;
}

export type AniListSeasonShow = CatalogSeasonMedia;

export interface CatalogSeasonResponse {
  provenance?: import('$lib/catalog/providers').CatalogProvenance;
  cacheWarning?: string;
  season: AnimeSeason;
  year: number;
  shows: AniListSeasonShow[];
}

export type AniListSeasonResponse = CatalogSeasonResponse;

export interface ArchiveShow {
  title: string;
  page: string;
  provider?: TorrentProviderId;
}

export interface ArchiveIndex {
  cacheWarning?: string;
  shows: ArchiveShow[];
}

export interface ReleaseDownload {
  res: string;
  torrent: string;
  magnet: string;
  alternates?: TorrentSource[];
  xdcc?: string;
  releaseTitle?: string;
  seeders?: number;
  batch?: boolean;
}

export interface EpisodeRelease {
  hdr?: boolean;
  standard?: ReleaseDownload[];
  provider?: TorrentProviderId;
  time: string;
  release_date: string;
  show: string;
  episode: string;
  downloads: ReleaseDownload[];
}

export interface ShowDetails {
  providerWarnings?: string[];
  archive_title?: string;
  title: string;
  synopsis: string;
  image_url: string;
  banner_image_url?: string;
  slug: string;
  provider?: TorrentProviderId;
  episode: Record<string, EpisodeRelease>;
  batch: Record<string, EpisodeRelease>;
  trailer?: {
    id: string;
    site: string;
    thumbnail?: string;
  };
  genres?: string[];
  year?: number;
  season?: AnimeSeason;
  start_date?: AniListDate;
  end_date?: AniListDate;
  format?: string;
  status?: string;
  episode_count?: number;
  duration?: number;
  average_score?: number;
  popularity?: number;
  source?: string;
  country_of_origin?: string;
  tags?: AniListMediaTag[];
  studios?: {
    nodes?: AniListStudio[];
  };
  next_airing_episode?: AniListAiringEpisode;
  streaming_episodes?: AniListStreamingEpisode[];
  metadata_source?: string;
  metadata_url?: string;
  metadata_id?: number;
  mal_id?: number;
  has_series_prequel?: boolean;
  relations?: {
    edges?: AniListRelationEdge[];
  };
}
