import { validSearchQuery } from '$lib/catalog/providers';
import { isRecord } from '$lib/catalog/guards';
import { normalizeCatalogTitle } from '$lib/catalog/matching';
import { decodeEntities } from '$lib/catalog/presentation';
import type { NyaaRelease, SubsPleaseRelease } from '$lib/types';

export interface ReleaseSeries {
  title: string;
  aliases?: string[];
  episodes?: number;
  format?: string;
  status?: string;
  year?: number;
}

interface EpisodeRange {
  first: number;
  last: number;
  inferred?: boolean;
}

interface Candidate extends EpisodeRange {
  release: NyaaRelease;
  resolution: string;
}

const VIDEO_EXTENSION = /\.(?:mkv|mk3d|mp4|m4v|mov|webm|avi|ts|m2ts)$/i;
const RESOLUTION = /(?:^|[^\d])(480|540|576|720|1080|1440|2160)p\b/i;
const DIMENSIONS = /\d{3,4}x(480|540|576|720|1080|1440|2160)\b/i;
const SEASON_EPISODE = /^(.+?)[ .-]+S(\d{1,2})[ .-]*EP?(\d{1,4}(?:\.\d{1,2})?)(?:v\d+)?(?:\s*[-~–—]\s*E?(\d{1,4}))?(?=$|[\s.[(\])|-])/i;
const EPISODE = /^(.+?)(?:\s+[-–—]\s*|\s+(?:EP(?:ISODE)?\.?|E|#)\s*|\s+\[)(\d{1,4}(?:\.\d{1,2})?)(?:v\d+)?(?:\s*[-~–—]\s*(\d{1,4}))?(?=$|[\s[(\])|])/i;
const TRAILING_NUMBER = /^(.+?)\s+(\d{2,4})(?:v\d+)?(?:\s*[-~–—]\s*(\d{1,4}))?(?=$|[\s[(])/i;
const SEASON_PACK = /^(.+?)[ .-]+[([]?(?:S|Season\s+)(\d{1,2})(?=$|[ .\])[(|-])/i;
const MULTIPLE_SEASONS = /\b(?:S\d{1,2}(?:E\d+)?\s*[-~–—+&]\s*S\d|S\d{1,2}[-~–—+&]\d{1,2}\b|Seasons?\s*\d{1,2}\s*[-~–—+&]\s*\d{1,2}\b)/i;
const SPECIAL = /\b(?:OVA|OAD|SP|Specials?|Trailers?|Movies?|Preview|NCOP|NCED)\b/i;
const MAX_BATCH = 500;
const RSS_LIMIT = 75;

export function normalizeNyaaReleases(value: unknown): NyaaRelease[] {
  if (!Array.isArray(value) || value.length > RSS_LIMIT) throw new Error('Nyaa.si returned an invalid release list.');
  const seen = new Set<string>();
  const releases: NyaaRelease[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.title !== 'string' || !item.title.trim()
      || item.title.length > 768 || /[\u0000-\u001f\u007f-\u009f]/.test(item.title)
      || typeof item.infoHash !== 'string' || !/^[0-9a-f]{40}$/i.test(item.infoHash)
      || typeof item.publishedAt !== 'string' || item.publishedAt.length > 64 || /[\u0000-\u001f\u007f-\u009f]/.test(item.publishedAt)
      || typeof item.seeders !== 'number' || !Number.isSafeInteger(item.seeders) || item.seeders < 0
      || typeof item.trusted !== 'boolean' || typeof item.remake !== 'boolean') continue;
    const infoHash = item.infoHash.toLowerCase();
    if (seen.has(infoHash)) continue;
    seen.add(infoHash);
    releases.push({
      title: item.title.trim(), infoHash, publishedAt: item.publishedAt,
      seeders: item.seeders, trusted: item.trusted, remake: item.remake
    });
  }
  return releases;
}

function seriesKey(value: string): string {
  return normalizeCatalogTitle(value.normalize('NFKC')).replaceAll(' ', '');
}

interface ReleaseTitle {
  seriesKey: string;
  season?: number;
  year?: number;
  resolution: string;
  range?: EpisodeRange;
  complete: boolean;
}

function parseTitle(title: string): ReleaseTitle | undefined {
  const clean = decodeEntities(title).normalize('NFKC').replace(VIDEO_EXTENSION, '')
    .replace(/[\s_]+/g, ' ').replace(/[ .-]{4,}/g, ' ')
    .replace(/^(?:\[[^\]]{1,80}\]\s*)+/, '').trim();
  const resolution = (clean.match(RESOLUTION) ?? clean.match(DIMENSIONS))?.[1];
  if (!resolution || MULTIPLE_SEASONS.test(clean)) return undefined;

  const yearTag = clean.match(/\s+[([]((?:19|20)\d{2})[\])]/);
  const year = yearTag ? Number(yearTag[1]) : undefined;
  const name = yearTag ? clean.replace(yearTag[0], '') : clean;
  const seasonEpisode = name.match(SEASON_EPISODE);
  const numbered = seasonEpisode ?? name.match(EPISODE) ?? name.match(TRAILING_NUMBER);
  if (numbered) {
    const [firstText, lastText] = numbered.slice(seasonEpisode ? 3 : 2);
    const first = Number(firstText);
    const last = Number(lastText ?? firstText);
    if (first < 1 || last < first || last - first >= MAX_BATCH ||
      (last !== first && !Number.isInteger(first))) return undefined;

    const prefix = numbered[1];
    const marker = prefix.match(/[ .-]+S(\d{1,2})$/i);
    const season = seasonEpisode ? Number(seasonEpisode[2]) : marker ? Number(marker[1]) : undefined;
    return {
      seriesKey: seriesKey(marker ? prefix.slice(0, marker.index) : prefix), season, year,
      resolution, range: { first, last }, complete: false
    };
  }

  const pack = name.match(SEASON_PACK);
  const prefix = pack?.[1] ?? name.split(/\s+(?:\(|\[|(?:480|720|1080|2160)p\b|(?:batch|complete)\b)/i)[0];
  if (SPECIAL.test(name.slice(prefix.length))) return undefined;
  return {
    seriesKey: seriesKey(prefix), season: pack ? Number(pack[2]) : undefined, year, resolution,
    complete: Boolean(pack) || /\b(?:batch|complete)\b/i.test(name)
  };
}

const titles = new WeakMap<NyaaRelease, { source: string; parsed?: ReleaseTitle }>();

function releaseTitle(release: NyaaRelease): ReleaseTitle | undefined {
  const cached = titles.get(release);
  if (cached?.source === release.title) return cached.parsed;
  const parsed = parseTitle(release.title);
  titles.set(release, { source: release.title, parsed });
  return parsed;
}

function matchEpisodes(series: ReleaseSeries, keys: Set<string>, title: ReleaseTitle): EpisodeRange | undefined {
  const { seriesKey: key, season, year, range } = title;
  if (!key || (year && series.year && year !== series.year)) return undefined;
  if (season === undefined) {
    if (!keys.has(key)) return undefined;
  } else if (season < 1 || (!keys.has(key + season) && !(season === 1 && keys.has(key)))) {
    return undefined;
  }
  if (range) return series.episodes && range.last > series.episodes ? undefined : range;
  if (series.format === 'MOVIE' || series.episodes === 1) return { first: 1, last: 1 };
  if (!title.complete || !series.episodes || series.episodes > MAX_BATCH
    || (series.status && series.status !== 'FINISHED')) return undefined;
  return { first: 1, last: series.episodes, inferred: true };
}

function candidates(series: ReleaseSeries, releases: readonly NyaaRelease[]): Candidate[] {
  const keys = new Set([series.title, ...(series.aliases ?? [])].map(seriesKey).filter(Boolean));
  return releases.flatMap((release): Candidate[] => {
    const title = releaseTitle(release);
    if (!title) return [];
    const range = matchEpisodes(series, keys, title);
    return range ? [{ ...range, release, resolution: title.resolution }] : [];
  });
}

function compareCandidates(a: Candidate, b: Candidate): number {
  return Number(b.release.seeders > 0) - Number(a.release.seeders > 0)
    || Number(Boolean(a.inferred)) - Number(Boolean(b.inferred))
    || Number(a.first !== a.last) - Number(b.first !== b.last)
    || Number(b.release.trusted) - Number(a.release.trusted)
    || Number(a.release.remake) - Number(b.release.remake)
    || b.release.seeders - a.release.seeders
    || a.release.infoHash.localeCompare(b.release.infoHash);
}

export function hasNyaaEpisodes(series: ReleaseSeries, releases: readonly NyaaRelease[]): boolean {
  return candidates(series, releases).length > 0;
}

export function nyaaEpisodes(series: ReleaseSeries, releases: readonly NyaaRelease[]): SubsPleaseRelease[] {
  const episodes = new Map<number, SubsPleaseRelease>();
  for (const { release, resolution, first, last } of candidates(series, releases).sort(compareCandidates)) {
    const timestamp = Date.parse(release.publishedAt);
    const date = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
    const download = {
      res: resolution,
      torrent: '',
      magnet: 'magnet:?xt=urn:btih:' + release.infoHash,
      releaseTitle: release.title,
      seeders: release.seeders,
      batch: first !== last
    };
    for (let number = first; number <= last; number++) {
      const current = episodes.get(number);
      if (current) {
        if (!current.downloads.some((item) => item.res === resolution)) current.downloads.push(download);
      } else {
        episodes.set(number, {
          provider: 'nyaa', show: series.title, time: date, release_date: date,
          episode: String(number).padStart(2, '0'), downloads: [download]
        });
      }
    }
  }
  return [...episodes.values()];
}

export async function findNyaaEpisodes(
  load: (query: string) => Promise<NyaaRelease[]>,
  series: ReleaseSeries,
  alternatives: (string | undefined)[],
  onPartialFailure: (reason: unknown) => void
): Promise<SubsPleaseRelease[]> {
  const base = series.title.replace(/\s+(?:season\s*\d+|\d+(?:st|nd|rd|th) season|S\d{1,2})$/i, '');
  const checked = new Set<string>();
  for (const title of [series.title, ...alternatives, base]) {
    if (!title || !validSearchQuery(title)) continue;
    const key = title.trim().toLowerCase();
    if (checked.has(key)) continue;
    checked.add(key);
    const releases = await load(title);
    const episodes = nyaaEpisodes(series, releases);
    const batchQuery = `${title} batch`;
    if (releases.length === RSS_LIMIT && series.status === 'FINISHED' && series.episodes
      && series.episodes > episodes.length && validSearchQuery(batchQuery)) {
      try {
        const packs = await load(batchQuery);
        const combined = nyaaEpisodes(series, [...releases, ...packs]);
        if (combined.length) return combined;
      } catch (reason) {
        if (!episodes.length) throw reason;
        onPartialFailure(reason);
      }
    }
    if (episodes.length) return episodes;
  }
  return [];
}
