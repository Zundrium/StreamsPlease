export interface TorrentFile {
  name: string;
  components: string[];
  length: number;
  included: boolean;
}

export interface TorrentDetails {
  id?: number;
  info_hash: string;
  name?: string | null;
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
  error?: string | null;
  live?: {
    download_speed: { mbps: number; human_readable?: string };
    upload_speed: { mbps: number; human_readable?: string };
    snapshot: { peer_stats: { live: number; seen: number; connecting: number } };
  } | null;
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

export type TorrentProviderId = string;

export type ProviderCapability = 'search' | 'archive' | 'schedule' | 'torrentFile' | 'releasePage';

export interface ConfiguredProvider {
  id: TorrentProviderId;
  label: string;
  description: string;
  enabled: boolean;
  capabilities: ProviderCapability[];
  pagePrefix?: string;
}

export interface ProviderConfig {
  name: string;
  url?: string;
  file?: string;
  updatedAt: number;
  error?: string;
  providers: ConfiguredProvider[];
}

export interface ProviderOffer {
  name: string;
  providers: number;
}

export interface TorrentProviderPreference {
  id: TorrentProviderId;
  enabled: boolean;
}

export interface SearchRelease {
  title: string;
  torrentId?: string;
  infoHash: string;
  magnet: string;
  publishedAt: string;
  seeders: number;
  trusted: boolean;
  remake: boolean;
}

export interface ReleaseSource {
  id: TorrentProviderId;
  label: string;
  load: (query: string) => Promise<SearchRelease[]>;
}

export interface TorrentSource {
  magnet: string;
  quality: string;
  releaseTitle?: string;
  seeders?: number;
}

export interface TorrentLink {
  magnet: string;
  infoHash: string;
  title: string;
}
