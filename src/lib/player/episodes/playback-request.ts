import type { PlaybackQuality } from '$lib/settings/types';
import { playbackSource, preferredDownload } from '$lib/catalog/media';
import type { ReleaseDownload, EpisodeRelease, ShowDetails } from '$lib/catalog/types';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { TorrentSource } from '$lib/torrent/types';

type Series = Pick<EpisodePlaybackRequest, 'anilistId' | 'slug' | 'title' | 'imageUrl' | 'day' | 'airingTime'>;

export function withRelease(request: EpisodePlaybackRequest, source: TorrentSource, alternates: TorrentSource[]) {
  const { hdr, releaseTitle, seeders, ...episode } = request;
  return { ...episode, ...source, alternates };
}

function alternatives(request: EpisodePlaybackRequest) {
  const key = (source: TorrentSource) => source.magnet.split('&', 1)[0].toLowerCase();
  const seen = new Set([key(request)]);
  return request.alternates?.filter(source => {
    const hash = key(source);
    if (seen.has(hash) || (source.hdr && source.seeders === 0)) return false;
    seen.add(hash);
    return true;
  }) ?? [];
}

export function anotherRelease(request: EpisodePlaybackRequest) {
  const choices = alternatives(request);
  const matching = choices.filter(source => Boolean(source.hdr) === Boolean(request.hdr));
  const next = matching.find(source => source.seeders !== 0) ?? matching[0];
  if (next) return withRelease(request, next, choices.filter(source => source !== next));
}

export function lowerRelease(request: EpisodePlaybackRequest) {
  const choices = alternatives(request);
  const lower = choices.filter(source => Number(source.quality) > 0 && Number(source.quality) < Number(request.quality))
    .sort((left, right) => Number(right.quality) - Number(left.quality));
  const next = lower.find(source => source.seeders !== 0) ?? lower[0];
  if (next) return withRelease(request, next, choices.filter(source => source !== next));
}

export function standardRelease(request: EpisodePlaybackRequest, quality: PlaybackQuality) {
  if (!request.hdr) return;
  const choices = alternatives(request).filter(source => !source.hdr);
  if (!choices.length) return;
  const seeded = choices.filter(source => source.seeders !== 0);
  const available = seeded.length ? seeded : choices;
  const selected = available.find(source => source.quality === quality) ?? available[0];
  return withRelease(request, selected, available.slice(available.indexOf(selected) + 1));
}

export function playbackRequest(
  details: ShowDetails | null, fallback: Series,
  release: EpisodeRelease, download: ReleaseDownload, currentMagnet?: string
): EpisodePlaybackRequest {
  return {
    anilistId: details?.metadata_id ?? fallback.anilistId,
    slug: details?.slug || fallback.slug,
    title: details?.title || fallback.title,
    imageUrl: details?.image_url || fallback.imageUrl,
    ...(details?.format === 'MOVIE' ? { movie: true } : {}),
    episode: release.episode,
    ...playbackSource(release, download, currentMagnet),
    day: fallback.day, airingTime: fallback.airingTime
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
