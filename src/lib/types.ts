import type { RoomMedia } from '$lib/room/protocol';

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
export type Phase = 'idle' | 'connecting' | 'buffering' | 'ready' | 'error';
export type AppView = 'player' | 'library' | 'search' | 'discovery' | 'subsplease' | 'account';
export type PlaybackQuality = '480' | '720' | '1080';
export type SubtitleLanguage = 'en' | 'ja' | 'nl';
export type DiscoveryVerdict = 'love' | 'maybe' | 'pass';
export type LinkedDevice = { id: string; name: string };
export type DevicePlayback = { media: RoomMedia; playing: boolean; position: number; duration: number; speed: number };
export type ProfileLink = { id: string; name: string; devices?: LinkedDevice[] };
export type DevicePairing = { code: string; modules: string; expiresIn: number };
export type ProfileRead = { contents: string; revision: string };
export type MobileAction =
  | { type: 'init'; language: string }
  | { type: 'destroy' | 'stop' | 'path' | 'position' | 'buffering' | 'background' }
  | { type: 'load'; url: string; start: number }
  | { type: 'seek'; seconds: number }
  | { type: 'pause' | 'mute' | 'fullscreen'; value: boolean }
  | { type: 'speed' | 'volume'; value: number }
  | { type: 'audio' | 'subtitles' | 'language'; value: string }
  | { type: 'viewport'; top: number; bottom: number; left: number; right: number };
export type ListStatus = 'Watching' | 'Completed' | 'On-Hold' | 'Dropped' | 'Plan to Watch';

export interface RatingMapping {
  anilistId: number;
  malId: number;
}

export interface MalRating {
  malId: number;
  title: string;
  score: number;
  episodes: number;
  watched: number;
  listStatus: ListStatus;
}
export type AnimeSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

export interface RuntimeInfo {
  appVersion: string;
  engine: string;
  engineVersion: string;
  streamPort: number;
  downloadDir: string;
  mpvAvailable: boolean;
  mpvVersion: string | null;
  trailerAvailable: boolean;
  trailerRuntimeVersion: string | null;
}

export type UpdateCheckResult =
  | { status: 'notConfigured' }
  | { status: 'upToDate' }
  | {
      status: 'available';
      version: string;
      currentVersion: string;
      notes?: string | null;
    };

export type Friend = { name: string; code: string };
export type FriendProfile = { id: string; friends: Friend[] };
export type Watching = { title: string; episode: string };
export type Series = { slug: string; anilistId?: number; title: string; imageUrl: string };
export type FriendStatus = { person: Friend; watching: Watching | null; rejoin: string | null };
export type SocialAction =
  | { type: 'add' }
  | { type: 'status' }
  | { type: 'invite'; watching: Watching | null }
  | { type: 'sync'; series: Series };
export type SocialAnswer = { friend: Friend | null; invite: string | null };
export type SocialRequest =
  | { type: 'friendRequest'; id: string; from: Friend }
  | { type: 'invitation'; id: string; from: Friend; watching: Watching | null }
  | { type: 'sync'; id: string; from: Friend; series: Series };
export type SocialEvent = SocialRequest | { type: 'expired'; id: string };

export type RoomHostResult = { invite: string };

export type RoomJoinResult = { selfId: number; hostName: string };

export type UpdateDownloadEvent =
  | { event: 'started'; data: { contentLength?: number } }
  | { event: 'progress'; data: { chunkLength: number } }
  | { event: 'finished' };

export type AppUpdateStatus =
  | {
      phase: 'available';
      version: string;
      currentVersion: string;
      notes?: string | null;
    }
  | {
      phase: 'downloading';
      version: string;
      downloadedBytes: number;
      totalBytes?: number;
    }
  | { phase: 'error'; message: string };

export interface TrailerPlaybackRequest {
  url: string;
  title: string;
  thumbnail?: string;
  viewport?: HTMLElement;
}

export interface TorrentFile {
  name: string;
  components: string[];
  length: number;
  included: boolean;
}

export interface TorrentDetails {
  id?: number;
  info_hash: string;
  name?: string;
  output_folder: string;
  files?: TorrentFile[];
}

export interface AddTorrentResponse {
  id?: number;
  details: TorrentDetails;
  output_folder: string;
}

export interface TorrentStats {
  state: 'initializing' | 'live' | 'paused' | 'error';
  file_progress: number[];
  progress_bytes: number;
  uploaded_bytes: number;
  total_bytes: number;
  finished: boolean;
  pieces?: boolean[];
  error?: string;
  live?: {
    download_speed: { mbps: number; human_readable?: string };
    upload_speed: { mbps: number; human_readable?: string };
    snapshot: { peer_stats: { live: number; seen: number; connecting: number } };
  };
}

export type SeedingStatus = 'streaming' | 'seeding' | 'partial' | 'downloading' | 'checking' | 'error';

export interface SeedingEpisode {
  infoHash: string;
  name: string;
  status: SeedingStatus;
  sizeBytes: number;
  downloadedBytes: number;
  uploadedBytes: number;
  ratio: number;
  uploadSpeedMbps: number;
  peers: number;
  addedAt: number;
  lastActiveAt: number;
  error?: string;
}

export interface SeedingOverview {
  targetRatio: number;
  defaultTargetRatio: number;
  cacheLimitBytes: number;
  cacheUsedBytes: number;
  totalUploadedBytes: number;
  uploadSpeedMbps: number;
  uploadLimitBps: number | null;
  episodes: SeedingEpisode[];
}

export interface TransferSpeeds {
  downloadMbps: number;
  uploadMbps: number;
}

export interface CurrentTorrent {
  id: number;
  details: TorrentDetails;
  video: TorrentFile;
  fileId: number;
}

export interface MpvTrack {
  id: number;
  type: 'video' | 'audio' | 'sub';
  lang?: string;
  title?: string;
  codec?: string;
  selected?: boolean;
  external?: boolean;
}

export interface PlaybackState {
  paused: boolean;
  time: number;
  duration: number;
  volume: number;
  muted: boolean;
  speed: number;
  mediaTitle?: string;
}

export interface EpisodeSegment {
  kind: 'opening' | 'ending';
  start: number;
  end: number;
}

export interface SubsPleaseScheduleShow {
  title: string;
  page: string;
  image_url: string;
  time: string;
  anilist_id?: number;
  subsplease_id?: number;
}

export interface SubsPleaseScheduleResponse {
  tz: string;
  schedule: Partial<Record<DayName, SubsPleaseScheduleShow[]>>;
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
  season: AnimeSeason;
  seasonYear: number;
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

export type AniListSeasonShow = CatalogSeasonMedia;

export interface CatalogSeasonResponse {
  provenance?: import('$lib/catalog/providers').CatalogProvenance;
  cacheWarning?: string;
  season: AnimeSeason;
  year: number;
  shows: AniListSeasonShow[];
}

export type AniListSeasonResponse = CatalogSeasonResponse;

export interface SubsPleaseIndexShow {
  title: string;
  page: string;
}

export interface SubsPleaseIndexResponse {
  cacheWarning?: string;
  shows: SubsPleaseIndexShow[];
}

export type TorrentProviderId = 'subsplease' | 'nyaa';

export interface TorrentProviderPreference {
  id: TorrentProviderId;
  enabled: boolean;
}

export interface NyaaRelease {
  title: string;
  torrentId?: number;
  infoHash: string;
  publishedAt: string;
  seeders: number;
  trusted: boolean;
  remake: boolean;
}

export interface TorrentSource {
  magnet: string;
  quality: string;
  releaseTitle?: string;
  seeders?: number;
}

export interface SubsPleaseDownload {
  res: string;
  torrent: string;
  magnet: string;
  alternates?: TorrentSource[];
  xdcc?: string;
  releaseTitle?: string;
  seeders?: number;
  batch?: boolean;
}

export interface SubsPleaseRelease {
  provider?: TorrentProviderId;
  time: string;
  release_date: string;
  show: string;
  episode: string;
  downloads: SubsPleaseDownload[];
}

export interface SubsPleaseShowResponse {
  providerWarnings?: string[];
  archive_title?: string;
  title: string;
  synopsis: string;
  image_url: string;
  banner_image_url?: string;
  slug: string;
  subsplease_id?: number;
  episode: Record<string, SubsPleaseRelease>;
  batch: Record<string, SubsPleaseRelease>;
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

export interface EpisodeResumePoint {
  episode: string;
  position: number;
  duration?: number;
  updatedAt: string;
}

export interface LibraryEntry {
  anilistId?: number;
  malId?: number;
  slug: string;
  subspleaseId?: number;
  title: string;
  imageUrl: string;
  bannerImageUrl?: string;
  synopsis?: string;
  genres?: string[];
  year?: number;
  averageScore?: number;
  trailer?: SubsPleaseShowResponse['trailer'];
  metadataId?: number;
  following: boolean;
  libraryDismissed?: boolean;
  discoveryVerdict?: DiscoveryVerdict;
  checkedAt?: string;
  day?: DayName;
  airingTime?: string;
  status?: string;
  nextAiringAt?: number;
  finishedAt?: number;
  episodeCount?: number;
  availableEpisodes: string[];
  watchedEpisodes: string[];
  resumePoint?: EpisodeResumePoint;
  addedAt: string;
  updatedAt: string;
}

export interface LibraryBackupEntry {
  anilistId?: number;
  subspleaseId?: number;
  slug: string;
  following: boolean;
  libraryDismissed?: boolean;
  discoveryVerdict?: DiscoveryVerdict;
  checkedAt?: string;
  watchedEpisodes: string[];
  resumePoint?: EpisodeResumePoint;
  addedAt: string;
  updatedAt: string;
}

export interface EpisodePlaybackRequest extends TorrentSource {
  anilistId?: number;
  slug: string;
  title: string;
  imageUrl: string;
  episode: string;
  alternates?: TorrentSource[];
  day?: DayName;
  airingTime?: string;
}
