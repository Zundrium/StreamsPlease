import { isRecord } from '$lib/shared/guards';
import { validCatalogId, validSeason } from '$lib/catalog/guards';
import type {
  AnimeSeason,
  AniListDate,
  AniListMediaTitle,
  AniListRelationEdge,
  AniListRelationNode,
  AniListSeasonResponse,
  AniListSeasonShow,
  CatalogMedia,
  ArchiveIndex,
  ArchiveShow
} from '$lib/catalog/types';

const MAX_SEASON_SHOWS = 200;
const MAX_INDEX_SHOWS = 3_000;
const MAX_RELATION_EDGES = 100;

type Reader<T> = (raw: unknown) => T | undefined;
type Readers<T> = { [K in keyof T]?: Reader<T[K]> };

function optionalFields<T extends object>(value: unknown, readers: Readers<T>): Partial<T> | undefined {
  if (!isRecord(value)) return;
  const fields: Partial<T> = {};
  for (const key in readers) {
    if (!Object.hasOwn(readers, key)) continue;
    const raw = value[key];
    if (raw === undefined || raw === null) continue;
    const field = readers[key]?.(raw);
    if (field === undefined) return;
    fields[key] = field;
  }
  return fields;
}

function text(maximum: number): Reader<string> {
  return (value) => typeof value === 'string' && value.length <= maximum ? value : undefined;
}

function integer(minimum = 0, maximum = Number.MAX_SAFE_INTEGER): Reader<number> {
  return (value) => typeof value === 'number' && Number.isSafeInteger(value)
    && value >= minimum && value <= maximum ? value : undefined;
}

function strings(limit: number, length: number): Reader<string[]> {
  return (value) => {
    if (!Array.isArray(value) || value.length > limit) return;
    if (value.every((item) => typeof item === 'string' && item.length <= length)) return [...value];
  };
}

function seasonName(value: unknown): AnimeSeason | undefined {
  return validSeason(value) ? value : undefined;
}

function catalogId(value: unknown): number | undefined {
  return validCatalogId(value) ? value : undefined;
}

export function titlePage(page: string): { id: string; season?: number } | undefined {
  const match = /^imdb-(tt\d{7,10})(?:-s([1-9]\d{0,3}))?$/.exec(page);
  return match ? { id: match[1], ...(match[2] ? { season: Number(match[2]) } : {}) } : undefined;
}

function titleKey(value: unknown): string | undefined {
  return typeof value === 'string' && titlePage(value) ? value : undefined;
}

const nonnegativeInteger = integer();
const positiveInteger = integer(1);
const seasonYear = integer(1940, 2200);

function normalizeTitle(value: unknown): AniListMediaTitle | undefined {
  const title = optionalFields<AniListMediaTitle>(value, {
    romaji: text(500), english: text(500), native: text(500), userPreferred: text(500)
  });
  return title && Object.values(title).some((field) => field?.trim()) ? title : undefined;
}

function normalizeCoverImage(value: unknown): CatalogMedia['coverImage'] {
  return optionalFields<NonNullable<CatalogMedia['coverImage']>>(value, {
    extraLarge: text(2_000), large: text(2_000), color: text(100)
  });
}

function normalizeDate(value: unknown): AniListDate | undefined {
  return optionalFields<AniListDate>(value, {
    year: integer(1, 9_999), month: integer(1, 12), day: integer(1, 31)
  });
}

function normalizeTrailer(value: unknown): CatalogMedia['trailer'] {
  const fields = optionalFields<NonNullable<CatalogMedia['trailer']>>(value, {
    id: text(500), site: text(100), thumbnail: text(2_000)
  });
  if (!fields?.id || !fields.site) return;
  return { ...fields, id: fields.id, site: fields.site };
}

function normalizeAiring(value: unknown): CatalogMedia['nextAiringEpisode'] {
  if (!isRecord(value)) return;
  const episode = positiveInteger(value.episode);
  const airingAt = positiveInteger(value.airingAt);
  const timeUntilAiring = nonnegativeInteger(value.timeUntilAiring);
  if (!episode || !airingAt || timeUntilAiring === undefined) return;
  return { episode, airingAt, timeUntilAiring };
}

const commonFields = {
  startDate: normalizeDate,
  synonyms: strings(100, 500),
  format: text(100),
  status: text(100),
  coverImage: normalizeCoverImage,
  siteUrl: text(2_000)
};

const relationFields = {
  ...commonFields,
  idMal: catalogId,
  type: text(100),
  episodes: integer(0, 100_000),
  season: seasonName,
  seasonYear
} satisfies Readers<AniListRelationNode>;

export function normalizeRelationNode(value: unknown): AniListRelationNode | undefined {
  if (!isRecord(value) || !validCatalogId(value.id)) return;
  const title = normalizeTitle(value.title);
  const fields = optionalFields(value, relationFields);
  if (!title || !fields) return;
  return { id: value.id, title, ...fields };
}

const edgeFields = {
  relationType: text(100),
  node: normalizeRelationNode
} satisfies Readers<AniListRelationEdge>;

function normalizeRelations(value: unknown): CatalogMedia['relations'] {
  if (!isRecord(value)) return;
  if (value.edges === undefined || value.edges === null) return {};
  if (!Array.isArray(value.edges) || value.edges.length > MAX_RELATION_EDGES) return;
  const edges: AniListRelationEdge[] = [];
  for (const raw of value.edges) {
    const edge = optionalFields(raw, edgeFields);
    if (!edge) return;
    edges.push(edge);
  }
  return { edges };
}

const mediaFields = {
  page: titleKey,
  description: text(100_000),
  trailer: normalizeTrailer,
  bannerImage: text(2_000),
  genres: strings(100, 100),
  endDate: normalizeDate,
  duration: nonnegativeInteger,
  averageScore: nonnegativeInteger,
  popularity: nonnegativeInteger,
  nextAiringEpisode: normalizeAiring,
  relations: normalizeRelations
} satisfies Readers<CatalogMedia>;

const showFields = {
  ...commonFields,
  ...mediaFields,
  idMal: positiveInteger,
  episodes: nonnegativeInteger
} satisfies Readers<AniListSeasonShow>;

function normalizeSeasonShow(value: unknown): AniListSeasonShow | undefined {
  if (!isRecord(value)) return;
  const id = positiveInteger(value.id);
  const title = normalizeTitle(value.title);
  const season = seasonName(value.season);
  const year = seasonYear(value.seasonYear);
  if (!id || !title || !season || !year) return;
  const fields = optionalFields(value, showFields);
  return fields && { id, title, season, seasonYear: year, ...fields };
}

export function normalizeSearchResponse(value: unknown): CatalogMedia[] | undefined {
  if (!Array.isArray(value) || value.length > 50) return;
  const results = new Map<number | string, CatalogMedia>();
  for (const raw of value) {
    const node = normalizeRelationNode(raw);
    const fields = optionalFields(raw, mediaFields);
    if (!node || !fields) return;
    results.set(fields.page ?? node.id, { ...node, ...fields });
  }
  return [...results.values()];
}

export function normalizeSeasonResponse(value: unknown): AniListSeasonResponse | undefined {
  if (!isRecord(value) || !Array.isArray(value.shows) || value.shows.length > MAX_SEASON_SHOWS) return;
  const season = seasonName(value.season);
  const year = seasonYear(value.year);
  if (!season || !year) return;
  const shows = new Map<number, AniListSeasonShow>();
  for (const item of value.shows) {
    const show = normalizeSeasonShow(item);
    if (!show || show.season !== season || show.seasonYear !== year) return;
    if (!shows.has(show.id)) shows.set(show.id, show);
  }
  return { season, year, shows: [...shows.values()] };
}

function validProviderSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,160}$/.test(value);
}

export function normalizeProviderIndex(value: unknown): ArchiveIndex | undefined {
  if (!isRecord(value) || !Array.isArray(value.shows) || value.shows.length > MAX_INDEX_SHOWS) return;
  const shows = new Map<string, ArchiveShow>();
  for (const item of value.shows) {
    if (!isRecord(item) || typeof item.title !== 'string' || !validProviderSlug(item.page)) return;
    const title = item.title.trim();
    if (!title || title.length > 500 || shows.has(item.page)) continue;
    shows.set(item.page, { title, page: item.page });
  }
  return { shows: [...shows.values()] };
}
