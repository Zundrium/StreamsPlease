import { airingTimestamp } from '$lib/catalog/airing';
import { DAY_ORDER, type DayName, type ShowDetails } from '$lib/catalog/types';
import type { DiscoveryVerdict, EpisodeResumePoint, LibraryBackupEntry, LibraryEntry } from '$lib/library/types';
import { isRecord } from '$lib/shared/guards';
import { MAX_EPISODES_PER_ENTRY } from '$lib/library/limits';
import { unique, sortEpisodeNumbers } from '$lib/library/episode-order';
import { activeResumePoint } from '$lib/library/resume';

export function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionalDate(value: unknown): string | undefined {
  const source = optionalString(value);
  return source && Number.isFinite(Date.parse(source)) ? source : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function optionalScore(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : undefined;
}

export function optionalId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

export function myAnimeListId(value: unknown): number | undefined {
  const id = optionalId(value);
  return id && id <= 2_147_483_647 ? id : undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

function optionalStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) ? stringArray(value) : undefined;
}

function episodeLabel(value: unknown): string | undefined {
  const episode = optionalString(value);
  return episode && episode.length <= 64 && !/\p{Cc}/u.test(episode) ? episode : undefined;
}

function resumePoint(value: unknown): EpisodeResumePoint | undefined {
  if (!isRecord(value)) return undefined;
  const episode = episodeLabel(value.episode);
  const position = optionalNumber(value.position);
  const duration = optionalNumber(value.duration);
  const updatedAt = optionalDate(value.updatedAt);
  if (!episode || position === undefined || position < 0 || !updatedAt) return undefined;
  if (duration !== undefined && duration <= 0) return undefined;
  return duration === undefined
    ? { episode, position, updatedAt }
    : { episode, position, duration, updatedAt };
}

function dayName(value: unknown): DayName | undefined {
  return typeof value === 'string' && DAY_ORDER.some((day) => day === value)
    ? (value as DayName)
    : undefined;
}

export function pageSlug(value: unknown): string | undefined {
  const slug = optionalString(value);
  return slug && slug.length <= 160 && /^[a-z0-9-]+$/.test(slug) ? slug : undefined;
}

function discoveryVerdict(value: unknown): DiscoveryVerdict | undefined {
  return value === 'love' || value === 'maybe' || value === 'pass' ? value : undefined;
}

function trailer(value: unknown): ShowDetails['trailer'] | undefined {
  if (!isRecord(value)) return undefined;
  const id = optionalString(value.id);
  const site = optionalString(value.site);
  if (!id || !site) return undefined;
  return { id, site, thumbnail: optionalString(value.thumbnail) };
}

function optionalField(
  value: Record<string, unknown>,
  key: string,
  validate: (field: unknown) => boolean
): boolean {
  return !(key in value) || value[key] === undefined || validate(value[key]);
}

function validEpisodes(field: unknown): boolean {
  return Array.isArray(field) && field.length <= MAX_EPISODES_PER_ENTRY &&
    field.every(item => episodeLabel(item) !== undefined);
}

export function isLibraryBackupEntry(value: unknown): value is LibraryBackupEntry {
  if (!isRecord(value)) return false;
  const validId = (field: unknown) => optionalId(field) !== undefined;
  const validBoolean = (field: unknown) => typeof field === 'boolean';
  const validDate = (field: unknown) => optionalDate(field) !== undefined;
  return Boolean(pageSlug(value.slug)) && validBoolean(value.following) &&
    validEpisodes(value.watchedEpisodes) && validDate(value.addedAt) && validDate(value.updatedAt) &&
    optionalField(value, 'anilistId', validId) &&
    optionalField(value, 'libraryDismissed', validBoolean) &&
    optionalField(value, 'discoveryVerdict', field => discoveryVerdict(field) !== undefined) &&
    optionalField(value, 'checkedAt', validDate) &&
    optionalField(value, 'resumePoint', field => resumePoint(field) !== undefined);
}

function artworkAndDetails(value: Record<string, unknown>) {
  return {
    imageUrl: typeof value.imageUrl === 'string' ? value.imageUrl : '',
    bannerImageUrl: optionalString(value.bannerImageUrl),
    synopsis: optionalString(value.synopsis),
    genres: optionalStringArray(value.genres),
    year: optionalNumber(value.year),
    averageScore: optionalScore(value.averageScore),
    trailer: trailer(value.trailer)
  };
}

function preferences(value: Record<string, unknown>) {
  const verdict = discoveryVerdict(value.discoveryVerdict);
  const libraryDismissed = optionalBoolean(value.libraryDismissed);
  return {
    following: verdict === 'love' && !libraryDismissed ? true : optionalBoolean(value.following) ?? true,
    libraryDismissed,
    discoveryVerdict: verdict,
    checkedAt: optionalDate(value.checkedAt)
  };
}

function schedule(value: Record<string, unknown>) {
  return {
    day: dayName(value.day),
    airingTime: optionalString(value.airingTime),
    status: optionalString(value.status),
    nextAiringAt: airingTimestamp(value.nextAiringAt),
    finishedAt: airingTimestamp(value.finishedAt),
    episodeCount: optionalNumber(value.episodeCount)
  };
}

function progress(value: Record<string, unknown>, now: string) {
  const watchedEpisodes = sortEpisodeNumbers(unique(stringArray(value.watchedEpisodes)));
  return {
    availableEpisodes: sortEpisodeNumbers(unique(stringArray(value.availableEpisodes))),
    watchedEpisodes,
    resumePoint: activeResumePoint(resumePoint(value.resumePoint), watchedEpisodes),
    addedAt: optionalDate(value.addedAt) ?? now,
    updatedAt: optionalDate(value.updatedAt) ?? now
  };
}

export function normalizeLibraryEntry(value: unknown, now: string): LibraryEntry | undefined {
  if (!isRecord(value)) return;
  const slug = pageSlug(value.slug);
  const title = optionalString(value.title);
  if (!slug || !title) return;
  const metadataId = optionalId(value.metadataId);
  return {
    slug, title, metadataId,
    anilistId: optionalId(value.anilistId) ?? metadataId,
    malId: myAnimeListId(value.malId),
    ...artworkAndDetails(value), ...preferences(value), ...schedule(value), ...progress(value, now)
  };
}
