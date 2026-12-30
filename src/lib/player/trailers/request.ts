import { decodeEntities } from '$lib/catalog/presentation';
import { youtubeTrailerSearchPlaybackUrl } from '$lib/player/trailers/links';

export interface TrailerPlaybackRequest {
  url: string;
  title: string;
  thumbnail?: string;
  viewport?: HTMLElement;
}

export function trailerRequest(title: string, thumbnail?: string, viewport?: HTMLElement): TrailerPlaybackRequest {
  return {
    url: youtubeTrailerSearchPlaybackUrl(title),
    title: `${decodeEntities(title)} · Trailer`,
    thumbnail: thumbnail || undefined,
    viewport
  };
}
