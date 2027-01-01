import {
  DAY_ORDER,
  type DayName,
  type ReleaseDownload,
  type EpisodeRelease,
  type ScheduleResponse,
  type ScheduleShow
} from '$lib/catalog/types';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { PlaybackQuality } from '$lib/settings/types';
import type { TorrentSource } from '$lib/torrent/types';

export interface TrailerSource {
  id?: string;
  site: string;
}

export interface TrailerLinks {
  watchUrl: string;
  embedUrl: string;
}

function youtubeLinks(id: string, origin: string): TrailerLinks {
  const parameters = new URLSearchParams({ rel: '0', playsinline: '1' });
  if (/^https?:\/\//.test(origin)) {
    parameters.set('origin', origin);
    parameters.set('widget_referrer', origin);
  }
  return {
    watchUrl: `https://www.youtube.com/watch?v=${id}`,
    embedUrl: `https://www.youtube.com/embed/${id}?${parameters}`
  };
}

export function trailerLinks(trailer: TrailerSource | null | undefined, origin = ''): TrailerLinks {
  if (!trailer?.id) return { watchUrl: '', embedUrl: '' };
  const id = encodeURIComponent(trailer.id);
  const site = trailer.site.toLowerCase();
  if (site === 'youtube') return youtubeLinks(id, origin);
  if (site === 'dailymotion') {
    return {
      watchUrl: `https://www.dailymotion.com/video/${id}`,
      embedUrl: `https://www.dailymotion.com/embed/video/${id}`
    };
  }
  return { watchUrl: '', embedUrl: '' };
}

function downloadSources({ magnet, res, releaseTitle, seeders, alternates = [] }: ReleaseDownload): TorrentSource[] {
  return [{
    magnet, quality: res,
    ...(releaseTitle ? { releaseTitle } : {}),
    ...(seeders === undefined ? {} : { seeders })
  }, ...alternates];
}

function rankedSources(release: EpisodeRelease, download: ReleaseDownload) {
  const lower = release.downloads
    .filter(({ magnet, res }) => magnet && Number(res) > 0 && Number(res) < Number(download.res))
    .sort((left, right) => Number(right.res) - Number(left.res));
  const sources = [download, ...lower].flatMap(downloadSources);
  if (!release.hdr) return sources;
  const standard = [...release.standard ?? []].sort((a, b) => Number(b.res) - Number(a.res));
  const hashes = new Set(sources.map(source => source.magnet.split('&', 1)[0].toLowerCase()));
  const backups = standard.flatMap(downloadSources).filter(source =>
    !hashes.has(source.magnet.split('&', 1)[0].toLowerCase()));
  return [...sources.map(source => ({ ...source, hdr: true })), ...backups];
}

export function playbackSource(
  release: EpisodeRelease,
  download: ReleaseDownload,
  currentMagnet?: string
): TorrentSource & Pick<EpisodePlaybackRequest, 'alternates'> {
  const sources = rankedSources(release, download);
  const index = Math.max(0, sources.findIndex(source => source.magnet === currentMagnet));
  const alternates = sources.slice(index + 1);
  return { ...sources[index], ...(alternates.length ? { alternates } : {}) };
}

export function preferredDownload(
  release: EpisodeRelease,
  preferredQuality: PlaybackQuality
): ReleaseDownload | undefined {
  return (
    release.downloads.find((download) => download.res === preferredQuality) ??
    [...release.downloads].sort((left, right) => Number(right.res) - Number(left.res))[0]
  );
}

export function scheduledProvider(
  slug: string,
  schedule: ScheduleResponse | null | undefined
): { show: ScheduleShow; day: DayName } | undefined {
  for (const day of DAY_ORDER) {
    const shows = schedule?.schedule?.[day];
    if (!Array.isArray(shows)) continue;
    const show = shows.find((candidate) => candidate?.page === slug);
    if (show) return { show, day };
  }
  return undefined;
}
