import { validTorrentId } from '$lib/torrent/releases/validation';
import { MAX_BATCH, VIDEO_EXTENSION, releaseTitle, seasonTitle, seriesKey, type ReleaseTitle } from '$lib/torrent/releases/titles';
import type { SearchRelease } from '$lib/torrent/types';

export interface ReleaseSeries {
  title: string;
  aliases?: string[];
  episodes?: number;
  format?: string;
  status?: string;
  year?: number;
}

export interface Candidate {
  release: SearchRelease;
  resolution: string;
  numbers: number[];
  batch: boolean;
  inferred: boolean;
}

function matchesSeries(series: ReleaseSeries, keys: Set<string>, requested: number | undefined, title: ReleaseTitle): boolean {
  const { seriesKey: key, season, year } = title;
  if (!key || (year && series.year && year !== series.year)) return false;
  if (season === undefined) return keys.has(key);
  if (requested !== undefined && requested !== season) return false;
  return season > 0 && (keys.has(key + season) || (season === 1 && keys.has(key)));
}

function numberedCandidate(release: SearchRelease, series: ReleaseSeries, title: ReleaseTitle): Candidate | undefined {
  const { range, resolution } = title;
  if (!range || (series.episodes && range.last > series.episodes)) return;
  if (!resolution && range.first === range.last) return;
  const numbers = Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first + i);
  return { release, resolution, numbers, batch: numbers.length > 1, inferred: false };
}

function unnumberedCandidate(release: SearchRelease, series: ReleaseSeries, title: ReleaseTitle): Candidate | undefined {
  const { resolution, complete } = title;
  if (series.format === 'MOVIE' || series.episodes === 1) {
    return resolution ? { release, resolution, numbers: [1], batch: false, inferred: false } : undefined;
  }
  if (VIDEO_EXTENSION.test(release.title)) return;
  const finished = !series.status || series.status === 'FINISHED';
  if (!finished && !(series.status === 'RELEASING' && complete && validTorrentId(release.torrentId))) return;
  const count = finished && resolution && complete && series.episodes && series.episodes <= MAX_BATCH ? series.episodes : 0;
  if (!count && !validTorrentId(release.torrentId)) return;
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  return { release, resolution, numbers, batch: true, inferred: true };
}

export function candidates(series: ReleaseSeries, releases: readonly SearchRelease[]): Candidate[] {
  const { base, season } = seasonTitle(series.title);
  const keys = new Set([series.title, ...(series.aliases ?? [])].map(seriesKey).filter(Boolean));
  if (season && season > 1) keys.delete(seriesKey(base));
  return releases.flatMap((release): Candidate[] => {
    const title = releaseTitle(release);
    if (!title || !matchesSeries(series, keys, season, title)) return [];
    if (!title.resolution && !validTorrentId(release.torrentId)) return [];
    const candidate = title.range
      ? numberedCandidate(release, series, title)
      : unnumberedCandidate(release, series, title);
    return candidate ? [candidate] : [];
  });
}

function compareCandidates(a: Candidate, b: Candidate): number {
  return b.release.seeders - a.release.seeders
    || Number(a.inferred) - Number(b.inferred)
    || Number(a.batch) - Number(b.batch)
    || Number(b.release.trusted) - Number(a.release.trusted)
    || Number(a.release.remake) - Number(b.release.remake)
    || a.release.infoHash.localeCompare(b.release.infoHash);
}

export function rankedCandidates(series: ReleaseSeries, releases: readonly SearchRelease[]): Candidate[] {
  return candidates(series, releases).sort(compareCandidates);
}
