import type { TorrentSource } from '$lib/torrent/types';
import type { DayName } from '$lib/catalog/types';

export type Phase = 'idle' | 'connecting' | 'buffering' | 'ready' | 'error';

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

export type EpisodeIdentity = Pick<EpisodePlaybackRequest, 'slug' | 'anilistId' | 'episode'>;

export interface EpisodePlaybackRequest extends TorrentSource {
  anilistId?: number;
  movie?: boolean;
  slug: string;
  title: string;
  imageUrl: string;
  episode: string;
  alternates?: TorrentSource[];
  day?: DayName;
  airingTime?: string;
}
