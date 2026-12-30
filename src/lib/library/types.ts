import type { DayName, ShowDetails } from '$lib/catalog/types';

export type DiscoveryVerdict = 'love' | 'maybe' | 'pass';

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
  title: string;
  imageUrl: string;
  bannerImageUrl?: string;
  synopsis?: string;
  genres?: string[];
  year?: number;
  averageScore?: number;
  trailer?: ShowDetails['trailer'];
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
