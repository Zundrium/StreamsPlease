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
}

interface Candidate {
  release: NyaaRelease;
  resolution: string;
  numbers: number[];
  batch: boolean;
  inferred: boolean;
}

type InspectPack = (torrentId: number, infoHash: string) => Promise<number[]>;

const VIDEO_EXTENSION = /\.(?:mkv|mk3d|mp4|m4v|mov|webm|avi|ts|m2ts)$/i;
const RESOLUTION = /(?:^|[^\d])(480|540|576|720|1080|1440|2160)p\b/i;
const DIMENSIONS = /\d{3,4}x(480|540|576|720|1080|1440|2160)\b/i;
const SEASON_EPISODE = /^(.+?)[ .-]+S(\d{1,2})[ .-]*EP?(\d{1,4}(?:\.\d{1,2})?)(?:v\d+)?(?:\s*[-~–—]\s*E?(\d{1,4}))?(?=$|[\s.[(\])|-])/i;
const EPISODE = /^(.+?)(?:\s+[-–—]\s*|\s+(?:EP(?:ISODE)?S?\.?|E|#)\s*|\s+[\[(])(\d{1,4}(?:\.\d{1,2})?)(?:v\d+)?(?:\s*[-~–—]\s*(?:EP?)?(\d{1,4}))?(?=$|[\s[(\])|+])/i;
const TRAILING_NUMBER = /^(.+?)\s+(\d{1,4})(?:v\d+)?(?:\s*[-~–—]\s*(\d{1,4}))?(?=$|[\s[(+])/i;
const SEASON_PACK = /^(.+?)[ .-]+[([]?(?:S|Season[ .]*)(\d{1,2})(?=$|[ .\])[(|-])/i;
const SEASON_SUFFIX = /\s+(?:season\s*(\d{1,2})|(\d{1,2})(?:st|nd|rd|th) season|S(\d{1,2}))$/i;
const MULTIPLE_SEASONS = /\b(?:S\d{1,2}(?:E\d+)?\s*[-~–—+&]\s*S\d|S\d{1,2}[-~–—+&]\d{1,2}\b|Seasons?\s*\d{1,2}\s*[-~–—+&]\s*\d{1,2}\b)/i;
const SPECIAL = /\b(?:OVA|OAD|SP|Specials?|Trailers?|Movies?|Preview|NCOP|NCED)\b/i;
const MAX_BATCH = 500;
const RSS_LIMIT = 75;
const MAX_PACK_LOOKUPS = 3;

export function validNyaaId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 0xffff_ffff;
}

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
      ...(validNyaaId(item.torrentId) ? { torrentId: item.torrentId } : {}),
      seeders: item.seeders, trusted: item.trusted, remake: item.remake
    });
  }
  return releases;
}

function seriesKey(value: string): string {
  const title = value.normalize('NFKC').replace(/\b(?:S|Season\s*)0+([1-9]\d?)\b/gi, 'Season $1');
  return normalizeCatalogTitle(title).replaceAll(' ', '');
}

function seasonTitle(title: string) {
  const suffix = title.match(SEASON_SUFFIX);
  const season = suffix?.slice(1).find(Boolean);
  return { base: suffix ? title.slice(0, suffix.index) : title, season: season ? Number(season) : undefined };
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
    .replace(/\b(?:S|Season\s+)(\d{1,2})\s+[-–—]\s+(\d{1,4})\s*[-~–—]\s*(\d{1,4})\b/gi, 'S$1E$2-$3')
    .replace(/\bS(\d{1,2})E(\d{1,4})\s*[-~–—]\s*S\1E(\d{1,4})\b/gi, 'S$1E$2-$3')
    .replace(/^(?:\[[^\]]{1,80}\]\s*)+/, '').trim();
  const resolution = (clean.match(RESOLUTION) ?? clean.match(DIMENSIONS))?.[1] ?? '';
  if (MULTIPLE_SEASONS.test(clean)) return undefined;

  const yearTag = clean.match(/\s+[([]((?:19|20)\d{2})[\])]/);
  const year = yearTag ? Number(yearTag[1]) : undefined;
  const name = yearTag ? clean.replace(yearTag[0], '') : clean;
  const seasonEpisode = name.match(SEASON_EPISODE);
  const pack = name.match(SEASON_PACK);
  const trailing = name.match(TRAILING_NUMBER);
  const numbered = seasonEpisode ?? name.match(EPISODE)
    ?? (trailing && (!pack || trailing[3]) && (trailing[2].length > 1 || trailing[3]) ? trailing : undefined);
  if (numbered) {
    const [firstText, lastText] = numbered.slice(seasonEpisode ? 3 : 2);
    const first = Number(firstText);
    const last = Number(lastText ?? firstText);
    if (first < 1 || last < first || last - first >= MAX_BATCH ||
      (last !== first && !Number.isInteger(first))) return undefined;

    const prefix = numbered[1];
    const marker = prefix.match(/[ .-]+(?:S|Season[ .]*)(\d{1,2})$/i);
    const season = seasonEpisode ? Number(seasonEpisode[2]) : marker ? Number(marker[1]) : undefined;
    return {
      seriesKey: seriesKey(marker ? prefix.slice(0, marker.index) : prefix), season, year,
      resolution, range: { first, last }, complete: false
    };
  }

  const prefix = pack?.[1] ?? name.split(/[ .]+(?:\(|\[|(?:480|540|576|720|1080|1440|2160)p\b|(?:batch|complete|collection)\b)/i)[0];
  if (SPECIAL.test(name.slice(prefix.length))) return undefined;
  return {
    seriesKey: seriesKey(prefix), season: pack ? Number(pack[2]) : undefined, year, resolution,
    complete: Boolean(pack) || /\b(?:batch|complete|collection)\b/i.test(name)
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

function matchesSeries(series: ReleaseSeries, keys: Set<string>, requested: number | undefined, title: ReleaseTitle): boolean {
  const { seriesKey: key, season, year } = title;
  if (!key || (year && series.year && year !== series.year)) return false;
  if (season === undefined) return keys.has(key);
  if (requested !== undefined && requested !== season) return false;
  return season > 0 && (keys.has(key + season) || (season === 1 && keys.has(key)));
}

function candidates(series: ReleaseSeries, releases: readonly NyaaRelease[]): Candidate[] {
  const { base, season } = seasonTitle(series.title);
  const keys = new Set([series.title, ...(series.aliases ?? [])].map(seriesKey).filter(Boolean));
  if (season && season > 1) keys.delete(seriesKey(base));
  return releases.flatMap((release): Candidate[] => {
    const title = releaseTitle(release);
    if (!title || !matchesSeries(series, keys, season, title)) return [];
    const { resolution, range } = title;
    if (!resolution && !validNyaaId(release.torrentId)) return [];
    if (range) {
      if (series.episodes && range.last > series.episodes) return [];
      if (!resolution && range.first === range.last) return [];
      const numbers = Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first + i);
      return [{ release, resolution, numbers, batch: numbers.length > 1, inferred: false }];
    }
    if (series.format === 'MOVIE' || series.episodes === 1) {
      return resolution ? [{ release, resolution, numbers: [1], batch: false, inferred: false }] : [];
    }
    if (VIDEO_EXTENSION.test(release.title)) return [];
    const finished = !series.status || series.status === 'FINISHED';
    if (!finished && !(series.status === 'RELEASING' && title.complete && validNyaaId(release.torrentId))) return [];
    const count = finished && resolution && title.complete && series.episodes && series.episodes <= MAX_BATCH ? series.episodes : 0;
    if (!count && !validNyaaId(release.torrentId)) return [];
    const numbers = Array.from({ length: count }, (_, i) => i + 1);
    return [{ release, resolution, numbers, batch: true, inferred: true }];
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

export function hasNyaaEpisodes(series: ReleaseSeries, releases: readonly NyaaRelease[]): boolean {
  return candidates(series, releases).length > 0;
}

function downloadMagnet({ infoHash, torrentId }: NyaaRelease): string {
  const magnet = 'magnet:?xt=urn:btih:' + infoHash;
  if (!validNyaaId(torrentId)) return magnet;
  return magnet + '&xs=' + encodeURIComponent('https://nyaa.si/download/' + torrentId + '.torrent');
}

function buildEpisodes(series: ReleaseSeries, matches: Candidate[]): SubsPleaseRelease[] {
  const episodes = new Map<number, SubsPleaseRelease>();
  for (const { release, resolution, numbers, batch } of matches) {
    const timestamp = Date.parse(release.publishedAt);
    const date = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
    const download = {
      res: resolution,
      torrent: '',
      magnet: downloadMagnet(release),
      releaseTitle: release.title,
      seeders: release.seeders,
      batch
    };
    for (const number of numbers) {
      const current = episodes.get(number);
      if (current) {
        const primary = current.downloads.find((item) => item.res === resolution);
        if (!primary) current.downloads.push({ ...download });
        else if (release.seeders > 0 && primary.magnet !== download.magnet) {
          const others = primary.alternates ??= [];
          if (others.length < 3 && !others.some(({ magnet }) => magnet === download.magnet)) {
            others.push({
              magnet: download.magnet, quality: resolution,
              releaseTitle: release.title, seeders: release.seeders
            });
          }
        }
      } else {
        episodes.set(number, {
          provider: 'nyaa', show: series.title, time: date, release_date: date,
          episode: String(number).padStart(2, '0'), downloads: [{ ...download }]
        });
      }
    }
  }
  return [...episodes.values()];
}

export function nyaaEpisodes(series: ReleaseSeries, releases: readonly NyaaRelease[]): SubsPleaseRelease[] {
  return buildEpisodes(series, candidates(series, releases).sort(compareCandidates));
}

async function inspectPacks(
  matches: Candidate[],
  series: ReleaseSeries,
  inspect: InspectPack,
  report: (reason: unknown) => void
): Promise<void> {
  const covered = new Set<number>();
  let remaining = MAX_PACK_LOOKUPS;
  for (const match of matches) {
    const { torrentId, infoHash } = match.release;
    if (match.batch && validNyaaId(torrentId)) {
      const needed = match.numbers.length
        ? match.numbers.some((number) => !covered.has(number))
        : !covered.size || Boolean(series.episodes && covered.size < series.episodes);
      if (needed && remaining > 0) {
        remaining--;
        try {
          const actual = await inspect(torrentId, infoHash);
          const range = releaseTitle(match.release)?.range;
          match.numbers = actual.filter((n) => (!series.episodes || n <= series.episodes)
            && (!range || (n >= range.first && n <= range.last))).slice(0, MAX_BATCH);
        } catch (reason) {
          report(reason);
          break;
        }
      } else if (needed && match.inferred) {
        match.numbers = match.numbers.filter((n) => covered.has(n));
      }
    }
    for (const n of match.numbers) covered.add(n);
  }
}

function packQueries(title: string): string[] {
  const { base, season } = seasonTitle(title);
  return [title + ' batch', base + ' S' + String(season ?? 1).padStart(2, '0'), title + ' complete'];
}

export function additionalPackSearch(query: string, results: ReleaseSeries[], releases: NyaaRelease[]) {
  if (releases.length !== RSS_LIMIT) return;
  const key = seriesKey(query);
  const series = results.find((result) => result.status === 'FINISHED' && result.format !== 'MOVIE'
    && [result.title, ...(result.aliases ?? [])].some((title) => seriesKey(title) === key));
  if (!series || hasNyaaEpisodes(series, releases)) return;
  return { series, queries: packQueries(query).filter((term) => term !== query && validSearchQuery(term)) };
}

export async function findNyaaEpisodes(
  load: (query: string) => Promise<NyaaRelease[]>,
  series: ReleaseSeries,
  alternatives: (string | undefined)[],
  onPartialFailure: (reason: unknown) => void,
  inspect?: InspectPack
): Promise<SubsPleaseRelease[]> {
  const { base } = seasonTitle(series.title);
  const checked = new Set<string>();
  const releases = new Map<string, NyaaRelease>();
  let matches: Candidate[] = [];
  let checkedPacks = false;
  async function search(title: string): Promise<number> {
    const key = title.trim().toLowerCase();
    if (checked.has(key) || !validSearchQuery(title)) return 0;
    checked.add(key);
    const found = await load(title);
    for (const release of found) releases.set(release.infoHash + release.title, release);
    matches = candidates(series, [...releases.values()]).sort(compareCandidates);
    return found.length;
  }
  function needsMore(): boolean {
    if (!matches.length) return true;
    if (series.status !== 'FINISHED' || !series.episodes) return false;
    const available = new Set(matches.flatMap((match) => match.numbers));
    return available.size < series.episodes && !matches.some((match) => match.batch && !match.numbers.length);
  }
  try {
    for (const title of [series.title, ...alternatives, base]) {
      if (!title) continue;
      const count = await search(title);
      if (count === RSS_LIMIT && !checkedPacks && series.status === 'FINISHED' && needsMore()) {
        checkedPacks = true;
        for (const query of packQueries(title)) {
          await search(query);
          if (!needsMore()) break;
        }
      }
      if (matches.length) break;
    }
  } catch (reason) {
    if (!matches.length) throw reason;
    onPartialFailure(reason);
  }
  if (inspect) await inspectPacks(matches, series, inspect, onPartialFailure);
  return buildEpisodes(series, matches);
}
