import type { AniListMatchableMedia, ArchiveShow } from '$lib/catalog/types';
import { decodeEntities } from '$lib/catalog/presentation';
import { isRecord } from '$lib/shared/guards';

const PROVIDER_MAP_KEY = 'streamsplease.provider-map.v3';
const OLD_PROVIDER_MAP_KEY = 'streamsplease.provider-map.v2';
const ANY_PROVIDER = '';
export const CONFIRMED_MATCH_CONFIDENCE = 0.95;

export type ProviderMappings = Record<string, Record<string, string>>;

export interface ProviderMatch {
  provider: ArchiveShow;
  confidence: number;
}

const ROMAN_NUMBERS: Record<string, string> = {
  II: '2', III: '3', IV: '4', V: '5', VI: '6', VII: '7', VIII: '8', IX: '9', X: '10'
};

export function normalizeCatalogTitle(value: string): string {
  return decodeEntities(value)
    .replace(/\b(II|III|IV|V|VI|VII|VIII|IX|X)(?=\s*(?::|[-–—]|$))/gi,
      (roman) => ROMAN_NUMBERS[roman.toUpperCase()] ?? roman)
    .toLowerCase()
    .replace(/\b(\d+)(?:st|nd|rd|th)\s+season\b/g, '$1')
    .replace(/\bseason\s*(\d+)\b/g, '$1')
    .replace(/\bs\s*(\d+)\b/g, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface PreparedTitle {
  compact: string;
  tokens: Set<string>;
  numbers: string;
}

interface PreparedProvider {
  provider: ArchiveShow;
  title: PreparedTitle;
}

function prepareTitle(value: string): PreparedTitle | undefined {
  const normalized = normalizeCatalogTitle(value);
  if (!normalized) return undefined;
  return {
    compact: normalized.replaceAll(' ', ''),
    tokens: new Set(normalized.split(' ')),
    numbers: [...normalized.matchAll(/\b\d+\b/g)].map(([number]) => number).join(':')
  };
}

function titleSimilarity(source: PreparedTitle, candidate: PreparedTitle): number {
  if (source.compact === candidate.compact) return 1;
  if (source.numbers !== candidate.numbers) return 0;
  const shared = [...source.tokens].filter((token) => candidate.tokens.has(token)).length;
  const tokenScore = (2 * shared) / (source.tokens.size + candidate.tokens.size);
  const contains = source.compact.includes(candidate.compact) || candidate.compact.includes(source.compact);
  const containmentScore = contains
    ? 0.7 + (0.2 * Math.min(source.compact.length, candidate.compact.length)) /
      Math.max(source.compact.length, candidate.compact.length)
    : 0;
  return Math.min(0.94, Math.max(tokenScore, containmentScore));
}

export function animeTitles(show: AniListMatchableMedia): string[] {
  return [show.title.userPreferred, show.title.english, show.title.romaji,
    show.title.native, ...(show.synonyms ?? [])]
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()));
}

function validMapping(id: string, slug: unknown): slug is string {
  return /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) &&
    typeof slug === 'string' && /^[a-z0-9-]{1,160}$/.test(slug);
}

function readMappings(key: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}');
  return isRecord(parsed) ? parsed : {};
}

function validMappings(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter((entry): entry is [string, string] => validMapping(entry[0], entry[1])));
}

export function loadProviderMappings(): ProviderMappings {
  if (typeof window === 'undefined') return {};
  try {
    const saved = Object.entries(readMappings(PROVIDER_MAP_KEY));
    return {
      [ANY_PROVIDER]: validMappings(readMappings(OLD_PROVIDER_MAP_KEY)),
      ...Object.fromEntries(saved.map(([provider, mappings]) => [provider, validMappings(mappings)]))
    };
  } catch {
    return {};
  }
}

export function saveProviderMapping(anilistId: number, { page, provider = ANY_PROVIDER }: Pick<ArchiveShow, 'page' | 'provider'>): void {
  if (typeof window === 'undefined' || !validMapping(String(anilistId), page)) return;
  const mappings = loadProviderMappings();
  if (mappings[provider]?.[anilistId] === page) return;
  mappings[provider] = { ...mappings[provider], [anilistId]: page };
  try {
    window.localStorage.setItem(PROVIDER_MAP_KEY, JSON.stringify(mappings));
  } catch {
    return;
  }
}

type PreparedArchives = Map<string, PreparedProvider[]>;

const preparedArchiveCache = new WeakMap<ArchiveShow[], PreparedArchives>();

function prepareArchives(shows: ArchiveShow[]): PreparedArchives {
  const cached = preparedArchiveCache.get(shows);
  if (cached) return cached;
  const archives: PreparedArchives = new Map();
  for (const show of shows) {
    const title = prepareTitle(show.title);
    if (!title) continue;
    const provider = show.provider ?? ANY_PROVIDER;
    const archive = archives.get(provider) ?? [];
    archive.push({ provider: show, title });
    archives.set(provider, archive);
  }
  preparedArchiveCache.set(shows, archives);
  return archives;
}

function savedPage(mappings: ProviderMappings, provider: string, id: number): string | undefined {
  return mappings[provider]?.[id] ?? mappings[ANY_PROVIDER]?.[id];
}

function firstConfirmed(matches: ProviderMatch[]): ProviderMatch | undefined {
  return matches.find(({ confidence }) => confidence >= CONFIRMED_MATCH_CONFIDENCE)
    ?? matches.sort((left, right) => right.confidence - left.confidence)[0];
}

export function matchArchiveSeason(
  shows: AniListMatchableMedia[],
  providerShows: ArchiveShow[],
  mappings: ProviderMappings = loadProviderMappings()
): Map<number, ProviderMatch> {
  const matches = new Map<number, ProviderMatch>();
  const archives = [...prepareArchives(providerShows)];
  for (const show of shows) {
    const match = firstConfirmed(archives.flatMap(([provider, prepared]) =>
      preferredMatch(rankProviders(show, prepared), savedPage(mappings, provider, show.id)) ?? []));
    if (match) matches.set(show.id, match);
  }
  return matches;
}

function rankProviders(show: AniListMatchableMedia, providers: PreparedProvider[]): ProviderMatch[] {
  const titles = animeTitles(show).flatMap((title) => {
    const prepared = prepareTitle(title);
    return prepared ? [prepared] : [];
  });
  return providers.map(({ provider, title }) => ({
    provider,
    confidence: titles.reduce((score, source) => Math.max(score, titleSimilarity(source, title)), 0)
  })).filter(({ confidence }) => confidence >= 0.68)
    .sort((left, right) => right.confidence - left.confidence);
}

function preferredMatch(ranked: ProviderMatch[], slug?: string): ProviderMatch | undefined {
  const [best, runnerUp] = ranked;
  if (!best) return undefined;
  const saved = ranked.find(({ provider, confidence }) =>
    provider.page === slug && confidence >= CONFIRMED_MATCH_CONFIDENCE);
  if (saved) return saved;
  const ambiguous = runnerUp && best.confidence - runnerUp.confidence < 0.03;
  return { ...best, confidence: ambiguous ? Math.min(best.confidence, 0.94) : best.confidence };
}

export function matchArchiveShow(
  show: AniListMatchableMedia,
  providerShows: ArchiveShow[],
  mappings: ProviderMappings = loadProviderMappings()
): ProviderMatch | undefined {
  return matchArchiveSeason([show], providerShows, mappings).get(show.id);
}

export function searchArchive(query: string, shows: ArchiveShow[]): ArchiveShow[] {
  const terms = normalizeCatalogTitle(query).split(' ').filter(Boolean);
  if (!terms.length) return [];
  return shows.filter((show) => {
    const title = normalizeCatalogTitle(show.title);
    return terms.every((term) => title.includes(term));
  });
}
