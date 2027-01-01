import { normalizeCatalogTitle } from '$lib/catalog/matching';
import { decodeEntities } from '$lib/catalog/presentation';
import type { SearchRelease } from '$lib/torrent/types';

interface EpisodeRange {
  first: number;
  last: number;
}

export const VIDEO_EXTENSION = /\.(?:mkv|mk3d|mp4|m4v|mov|webm|avi|ts|m2ts)$/i;
const RESOLUTION = /(?:^|[^\d])(480|540|576|720|1080|1440|2160)p\b/i;
const DIMENSIONS = /\d{3,4}x(480|540|576|720|1080|1440|2160)\b/i;
const SEASON_EPISODE = /^(.+?)[ .-]+S(\d{1,2})[ .-]*EP?(\d{1,4}(?:\.\d{1,2})?)(?:v\d+)?(?:\s*[-~–—]\s*E?(\d{1,4}))?(?=$|[\s.[(\])|-])/i;
const EPISODE = /^(.+?)(?:\s+[-–—]\s*|\s+(?:EP(?:ISODE)?S?\.?|E|#)\s*|\s+[\[(])(\d{1,4}(?:\.\d{1,2})?)(?:v\d+)?(?:\s*[-~–—]\s*(?:EP?)?(\d{1,4}))?(?=$|[\s[(\])|+])/i;
const TRAILING_NUMBER = /^(.+?)\s+(\d{1,4})(?:v\d+)?(?:\s*[-~–—]\s*(\d{1,4}))?(?=$|[\s[(+])/i;
const SEASON_PACK = /^(.+?)[ .-]+[([]?(?:S|Season[ .]*)(\d{1,2})(?=$|[ .\])[(|-])/i;
const SEASON_SUFFIX = /\s+(?:season\s*(\d{1,2})|(\d{1,2})(?:st|nd|rd|th) season|S(\d{1,2}))$/i;
const MULTIPLE_SEASONS = /\b(?:S\d{1,2}(?:E\d+)?\s*[-~–—+&]\s*S\d|S\d{1,2}[-~–—+&]\d{1,2}\b|Seasons?\s*\d{1,2}\s*[-~–—+&]\s*\d{1,2}\b)/i;
const SPECIAL = /\b(?:OVA|OAD|SP|Specials?|Trailers?|Movies?|Preview|NCOP|NCED)\b/i;
export const MAX_BATCH = 500;

export function seriesKey(value: string): string {
  const title = value.normalize('NFKC').replace(/\b(?:S|Season\s*)0+([1-9]\d?)\b/gi, 'Season $1');
  return normalizeCatalogTitle(title).replaceAll(' ', '');
}

export function seasonTitle(title: string) {
  const suffix = title.match(SEASON_SUFFIX);
  const season = suffix?.slice(1).find(Boolean);
  return { base: suffix ? title.slice(0, suffix.index) : title, season: season ? Number(season) : undefined };
}

export interface ReleaseTitle {
  seriesKey: string;
  season?: number;
  year?: number;
  resolution: string;
  range?: EpisodeRange;
  complete: boolean;
}

function cleanTitle(title: string): string {
  return decodeEntities(title).normalize('NFKC').replace(VIDEO_EXTENSION, '')
    .replace(/[\s_]+/g, ' ').replace(/[ .-]{4,}/g, ' ')
    .replace(/\b(?:S|Season\s+)(\d{1,2})\s+[-–—]\s+(\d{1,4})\s*[-~–—]\s*(\d{1,4})\b/gi, 'S$1E$2-$3')
    .replace(/\bS(\d{1,2})E(\d{1,4})\s*[-~–—]\s*S\1E(\d{1,4})\b/gi, 'S$1E$2-$3')
    .replace(/^(?:\[[^\]]{1,80}\]\s*)+/, '').trim();
}

function numberedTitle(match: RegExpMatchArray, explicitSeason?: number) {
  const [firstText, lastText] = match.slice(explicitSeason === undefined ? 2 : 3);
  const first = Number(firstText);
  const last = Number(lastText ?? firstText);
  if (first < 1 || last < first || last - first >= MAX_BATCH ||
    (last !== first && !Number.isInteger(first))) return undefined;

  const prefix = match[1];
  const marker = prefix.match(/[ .-]+(?:S|Season[ .]*)(\d{1,2})$/i);
  const season = explicitSeason ?? (marker ? Number(marker[1]) : undefined);
  const key = seriesKey(marker ? prefix.slice(0, marker.index) : prefix);
  return { seriesKey: key, season, range: { first, last }, complete: false };
}

function unnumberedTitle(name: string, pack: RegExpMatchArray | null) {
  const prefix = pack?.[1] ?? name.split(/[ .]+(?:\(|\[|(?:480|540|576|720|1080|1440|2160)p\b|(?:batch|complete|collection)\b)/i)[0];
  if (SPECIAL.test(name.slice(prefix.length))) return undefined;
  return {
    seriesKey: seriesKey(prefix), season: pack ? Number(pack[2]) : undefined,
    complete: Boolean(pack) || /\b(?:batch|complete|collection)\b/i.test(name)
  };
}

function titleIdentity(name: string) {
  const seasonEpisode = name.match(SEASON_EPISODE);
  if (seasonEpisode) return numberedTitle(seasonEpisode, Number(seasonEpisode[2]));
  const episode = name.match(EPISODE);
  if (episode) return numberedTitle(episode);
  const pack = name.match(SEASON_PACK);
  const trailing = name.match(TRAILING_NUMBER);
  if (trailing && (!pack || trailing[3]) && (trailing[2].length > 1 || trailing[3])) return numberedTitle(trailing);
  return unnumberedTitle(name, pack);
}

function parseTitle(title: string): ReleaseTitle | undefined {
  const clean = cleanTitle(title);
  const resolution = (clean.match(RESOLUTION) ?? clean.match(DIMENSIONS))?.[1] ?? '';
  if (MULTIPLE_SEASONS.test(clean)) return undefined;

  const yearTag = clean.match(/\s+[([]((?:19|20)\d{2})[\])]/);
  const year = yearTag ? Number(yearTag[1]) : undefined;
  const name = yearTag ? clean.replace(yearTag[0], '') : clean;
  const identity = titleIdentity(name);
  return identity && { ...identity, year, resolution };
}

const titles = new WeakMap<SearchRelease, { source: string; parsed?: ReleaseTitle }>();

export function releaseTitle(release: SearchRelease): ReleaseTitle | undefined {
  const source = release.matchTitle ?? release.title;
  const cached = titles.get(release);
  if (cached?.source === source) return cached.parsed;
  const parsed = parseTitle(source);
  titles.set(release, { source, parsed });
  return parsed;
}
