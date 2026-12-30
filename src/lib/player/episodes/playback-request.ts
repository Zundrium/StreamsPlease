import type { PlaybackQuality } from '$lib/settings/types';
import { playbackSource, preferredDownload } from '$lib/catalog/media';
import type { ReleaseDownload, EpisodeRelease, ShowDetails } from '$lib/catalog/types';
import type { EpisodePlaybackRequest } from '$lib/player/types';

type Series = Pick<EpisodePlaybackRequest, 'anilistId' | 'slug' | 'title' | 'imageUrl' | 'day' | 'airingTime'>;

export function playbackRequest(
  details: ShowDetails | null, fallback: Series,
  release: EpisodeRelease, download: ReleaseDownload, currentMagnet?: string
): EpisodePlaybackRequest {
  return {
    anilistId: details?.metadata_id ?? fallback.anilistId,
    slug: details?.slug || fallback.slug,
    title: details?.title || fallback.title,
    imageUrl: details?.image_url || fallback.imageUrl,
    episode: release.episode,
    ...playbackSource(release, download, currentMagnet),
    day: fallback.day,
    airingTime: fallback.airingTime
  };
}

export function quickPlayRequest(
  series: Series, details: ShowDetails, episode: string, quality: PlaybackQuality
) {
  const release = Object.values(details.episode).find(item => item.episode === episode);
  if (!release) throw new Error(`Episode ${episode} is no longer available.`);
  const download = preferredDownload(release, quality);
  if (!download?.magnet) throw new Error(`Episode ${episode} has no playable release.`);
  return playbackRequest(details, series, release, download);
}
