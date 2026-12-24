import { airingBadge, airingDateTimestamp, airingTimestamp } from '$lib/catalog/airing';
import { validCatalogId } from '$lib/catalog/guards';
import { episodeNumberKey } from '$lib/episodeMetadata';
import {
  DAY_ORDER,
  type AniListDate,
  type AniListSeasonShow,
  type DayName,
  type DiscoveryVerdict,
  type EpisodeResumePoint,
  type LibraryBackupEntry,
  type LibraryEntry,
  type SubsPleaseScheduleShow,
  type SubsPleaseShowResponse
} from '$lib/types';

const STORAGE_KEY = 'streamsplease.library.v2';
export const REGENERABLE_CACHE_KEYS = [
  'streamsplease.catalog-results.v1',
  'streamsplease.season-cache.v1',
  'streamsplease.provider-index.v1'
];
const EXPORT_FORMAT = 'streamsplease-library';
const EXPORT_VERSION = 1;
const MAX_LIBRARY_ENTRIES = 10_000;
const MAX_EPISODES_PER_ENTRY = 10_000;
export const MAX_LIBRARY_FILE_BYTES = 5_000_000;
export const WATCHED_PROGRESS_RATIO = 0.8;
export const RESUME_MIN_SECONDS = 10;

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionalDate(value: unknown): string | undefined {
  const source = optionalString(value);
  return source && Number.isFinite(Date.parse(source)) ? source : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalScore(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : undefined;
}

function optionalId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}

function myAnimeListId(value: unknown): number | undefined {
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

function activeResumePoint(
  point: EpisodeResumePoint | undefined,
  watchedEpisodes: readonly string[]
): EpisodeResumePoint | undefined {
  return point && !watchedEpisodes.includes(point.episode) ? point : undefined;
}

function dayName(value: unknown): DayName | undefined {
  return typeof value === 'string' && DAY_ORDER.some((day) => day === value)
    ? (value as DayName)
    : undefined;
}

function subspleaseSlug(value: unknown): string | undefined {
  const slug = optionalString(value);
  return slug && slug.length <= 160 && /^[a-z0-9-]+$/.test(slug) ? slug : undefined;
}

function discoveryVerdict(value: unknown): DiscoveryVerdict | undefined {
  return value === 'love' || value === 'maybe' || value === 'pass' ? value : undefined;
}

function trailer(value: unknown): SubsPleaseShowResponse['trailer'] | undefined {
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

export function isLibraryBackupEntry(value: unknown): value is LibraryBackupEntry {
  if (!isRecord(value)) return false;
  const validId = (field: unknown) => optionalId(field) !== undefined;
  const validBoolean = (field: unknown) => typeof field === 'boolean';
  const validDate = (field: unknown) => optionalDate(field) !== undefined;
  const validEpisodes = (field: unknown) =>
    Array.isArray(field) &&
    field.length <= MAX_EPISODES_PER_ENTRY &&
    field.every((item) => episodeLabel(item) !== undefined);

  return Boolean(subspleaseSlug(value.slug)) &&
    validBoolean(value.following) &&
    validEpisodes(value.watchedEpisodes) &&
    validDate(value.addedAt) &&
    validDate(value.updatedAt) &&
    optionalField(value, 'anilistId', validId) &&
    optionalField(value, 'subspleaseId', validId) &&
    optionalField(value, 'libraryDismissed', validBoolean) &&
    optionalField(value, 'discoveryVerdict', (field) => discoveryVerdict(field) !== undefined) &&
    optionalField(value, 'checkedAt', validDate) &&
    optionalField(value, 'resumePoint', (field) => resumePoint(field) !== undefined);
}

export function normalizeLibraryEntry(value: unknown, now: string): LibraryEntry | undefined {
  if (!isRecord(value)) return undefined;
  const slug = subspleaseSlug(value.slug);
  const title = optionalString(value.title);
  if (!slug || !title) return undefined;

  const metadataId = optionalId(value.metadataId);
  const verdict = discoveryVerdict(value.discoveryVerdict);
  const libraryDismissed = optionalBoolean(value.libraryDismissed);
  const watchedEpisodes = sortEpisodeNumbers(unique(stringArray(value.watchedEpisodes)));
  return {
    anilistId: optionalId(value.anilistId) ?? metadataId,
    malId: myAnimeListId(value.malId),
    slug,
    subspleaseId: optionalId(value.subspleaseId),
    title,
    imageUrl: typeof value.imageUrl === 'string' ? value.imageUrl : '',
    bannerImageUrl: optionalString(value.bannerImageUrl),
    synopsis: optionalString(value.synopsis),
    genres: optionalStringArray(value.genres),
    year: optionalNumber(value.year),
    averageScore: optionalScore(value.averageScore),
    trailer: trailer(value.trailer),
    metadataId,
    following:
      verdict === 'love' && libraryDismissed !== true
        ? true
        : optionalBoolean(value.following) ?? true,
    libraryDismissed,
    discoveryVerdict: verdict,
    checkedAt: optionalDate(value.checkedAt),
    day: dayName(value.day),
    airingTime: optionalString(value.airingTime),
    status: optionalString(value.status),
    nextAiringAt: airingTimestamp(value.nextAiringAt),
    finishedAt: airingTimestamp(value.finishedAt),
    episodeCount: optionalNumber(value.episodeCount),
    availableEpisodes: sortEpisodeNumbers(unique(stringArray(value.availableEpisodes))),
    watchedEpisodes,
    resumePoint: activeResumePoint(resumePoint(value.resumePoint), watchedEpisodes),
    addedAt: optionalDate(value.addedAt) ?? now,
    updatedAt: optionalDate(value.updatedAt) ?? now
  };
}

function normalizeLibraryEntries(value: unknown[]): LibraryEntry[] {
  const now = new Date().toISOString();
  const entries = value.flatMap((entry) => {
    const normalized = normalizeLibraryEntry(entry, now);
    return normalized ? [normalized] : [];
  });
  return collapseLibraryDuplicates(entries);
}

function collapseLibraryDuplicates(entries: LibraryEntry[]): LibraryEntry[] {
  const result: LibraryEntry[] = [];
  for (const entry of entries) {
    const matches = result.flatMap((existing, index) =>
      existing.slug === entry.slug ||
      (entry.anilistId !== undefined && existing.anilistId === entry.anilistId)
        ? [index]
        : []
    );
    if (matches.length === 0) {
      result.push(entry);
      continue;
    }
    const [first, ...rest] = matches;
    const identity = result[first];
    let merged = mergeLibraryEntry(identity, entry);
    for (const index of rest) merged = mergeLibraryEntry(merged, result[index]);
    result[first] = {
      ...merged,
      slug: identity.slug,
      anilistId: identity.anilistId ?? merged.anilistId,
      malId: identity.anilistId && merged.anilistId !== identity.anilistId ? identity.malId : merged.malId,
      metadataId: identity.metadataId ?? merged.metadataId,
      subspleaseId: identity.subspleaseId ?? merged.subspleaseId
    };
    for (const index of [...rest].reverse()) result.splice(index, 1);
  }
  return result;
}

function mergeLibraryEntry(current: LibraryEntry, imported: LibraryEntry): LibraryEntry {
  const currentUpdatedAt = Date.parse(current.updatedAt);
  const importedUpdatedAt = Date.parse(imported.updatedAt);
  const newer = importedUpdatedAt >= currentUpdatedAt ? imported : current;
  const older = newer === imported ? current : imported;
  const watchedEpisodes = sortEpisodeNumbers(unique([
    ...current.watchedEpisodes,
    ...imported.watchedEpisodes
  ]));
  return {
    ...older,
    ...newer,
    anilistId: newer.anilistId ?? older.anilistId,
    malId: newer.malId ?? older.malId,
    subspleaseId: newer.subspleaseId ?? older.subspleaseId,
    metadataId: newer.metadataId ?? older.metadataId,
    finishedAt: newer.finishedAt ?? (newer.status === older.status ? older.finishedAt : undefined),
    availableEpisodes: newer.availableEpisodes,
    watchedEpisodes,
    resumePoint: activeResumePoint(
      latestResumePoint(current.resumePoint, imported.resumePoint),
      watchedEpisodes
    ),
    addedAt:
      Date.parse(current.addedAt) <= Date.parse(imported.addedAt)
        ? current.addedAt
        : imported.addedAt
  };
}

function latestResumePoint(
  left: EpisodeResumePoint | undefined,
  right: EpisodeResumePoint | undefined
): EpisodeResumePoint | undefined {
  if (!left || !right) return left ?? right;
  return Date.parse(right.updatedAt) > Date.parse(left.updatedAt) ? right : left;
}

export function sortEpisodeNumbers(values: string[]): string[] {
  return [...values].sort((left, right) => {
    const leftNumber = Number.parseFloat(left);
    const rightNumber = Number.parseFloat(right);
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber - rightNumber;
    return left.localeCompare(right, undefined, { numeric: true });
  });
}

export function readLibraryState(): { entries: LibraryEntry[]; valid: boolean; stored: boolean } {
  try {
    const source = window.localStorage.getItem(STORAGE_KEY);
    if (source === null) return { entries: [], valid: true, stored: false };
    const raw: unknown = JSON.parse(source);
    if (!Array.isArray(raw)) return { entries: [], valid: false, stored: true };
    const entries = normalizeLibraryEntries(raw);
    return { entries, valid: entries.length === raw.length, stored: true };
  } catch {
    return { entries: [], valid: false, stored: false };
  }
}

export function loadLibrary(): LibraryEntry[] {
  return readLibraryState().entries;
}

function isQuotaError(reason: unknown): boolean {
  if (!isRecord(reason) && !(reason instanceof Error)) return false;
  const { name, code } = reason as { name?: unknown; code?: unknown };
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

export type LocalDataStorage = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'key' | 'length' | 'removeItem'>>;

function clearRegenerableCaches(storage: LocalDataStorage): void {
  if (!storage.key || !storage.removeItem || storage.length === undefined) return;
  const prefixes = REGENERABLE_CACHE_KEYS;
  const keys = new Set(prefixes);
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) keys.add(key);
    }
  } catch {
    return;
  }
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      continue;
    }
  }
}

export function writeLocalData(storage: LocalDataStorage, key: string, serialized: string): void {
  try {
    storage.setItem(key, serialized);
  } catch (reason) {
    if (!isQuotaError(reason)) throw reason;
    clearRegenerableCaches(storage);
    storage.setItem(key, serialized);
  }
}

export function saveLibrary(entries: LibraryEntry[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    writeLocalData(window.localStorage, STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export function createLibraryExport(entries: LibraryEntry[]): string {
  if (entries.length > MAX_LIBRARY_ENTRIES) {
    throw new Error('The current library contains too many entries.');
  }
  const backups: LibraryBackupEntry[] = entries.map((entry) => ({
    anilistId: entry.anilistId,
    subspleaseId: entry.subspleaseId,
    slug: entry.slug,
    following: entry.following,
    libraryDismissed: entry.libraryDismissed,
    discoveryVerdict: entry.discoveryVerdict,
    checkedAt: entry.checkedAt,
    watchedEpisodes: sortEpisodeNumbers(unique(entry.watchedEpisodes)),
    resumePoint: entry.resumePoint,
    addedAt: entry.addedAt,
    updatedAt: entry.updatedAt
  }));
  if (!backups.every(isLibraryBackupEntry)) {
    throw new Error('The current library contains data that cannot be exported.');
  }
  return JSON.stringify({
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    entries: backups
  }, null, 2);
}

export function parseLibraryExport(source: string): LibraryBackupEntry[] {
  if (new TextEncoder().encode(source).byteLength > MAX_LIBRARY_FILE_BYTES) {
    throw new Error('The selected library file is too large.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }

  if (!isRecord(parsed) || parsed.format !== EXPORT_FORMAT) {
    throw new Error('Choose a StreamsPlease library JSON file.');
  }
  if (parsed.version !== EXPORT_VERSION) {
    throw new Error('This library export version is not supported.');
  }
  if (!Array.isArray(parsed.entries)) {
    throw new Error('The library file does not contain an entries list.');
  }
  if (parsed.entries.length > MAX_LIBRARY_ENTRIES) {
    throw new Error('The library file contains too many entries.');
  }
  if (!parsed.entries.every(isLibraryBackupEntry)) {
    throw new Error('The library file contains an invalid entry.');
  }

  const anilistIds = new Set<number>();
  const slugs = new Set<string>();
  for (const entry of parsed.entries) {
    if ((entry.anilistId && anilistIds.has(entry.anilistId)) || slugs.has(entry.slug)) {
      throw new Error('The library file contains duplicate shows.');
    }
    if (entry.anilistId) anilistIds.add(entry.anilistId);
    slugs.add(entry.slug);
  }
  return parsed.entries;
}

export function mergeLibraryEntries(
  current: LibraryEntry[],
  imported: LibraryEntry[]
): LibraryEntry[] {
  if (current.length > MAX_LIBRARY_ENTRIES) {
    throw new Error('The current library contains too many entries.');
  }
  const merged = [...current];
  const anilistIds = new Map<number, number>();
  const slugs = new Map<string, number>();

  for (const [index, entry] of merged.entries()) {
    if (
      (entry.anilistId && anilistIds.has(entry.anilistId)) ||
      slugs.has(entry.slug)
    ) {
      throw new Error('The current library contains conflicting show identities.');
    }
    if (entry.anilistId) anilistIds.set(entry.anilistId, index);
    slugs.set(entry.slug, index);
  }

  for (const entry of imported) {
    const anilistIndex = entry.anilistId ? anilistIds.get(entry.anilistId) : undefined;
    const slugIndex = slugs.get(entry.slug);
    if (
      anilistIndex !== undefined &&
      slugIndex !== undefined &&
      anilistIndex !== slugIndex
    ) {
      throw new Error(`The imported identity for ${entry.title} conflicts with this library.`);
    }

    const index = anilistIndex ?? slugIndex;
    if (index === undefined) {
      if (merged.length >= MAX_LIBRARY_ENTRIES) {
        throw new Error('The imported library would contain too many entries.');
      }
      const nextIndex = merged.length;
      merged.push(entry);
      if (entry.anilistId) anilistIds.set(entry.anilistId, nextIndex);
      slugs.set(entry.slug, nextIndex);
      continue;
    }

    const previous = merged[index];
    if (
      previous.anilistId &&
      entry.anilistId &&
      previous.anilistId !== entry.anilistId
    ) {
      throw new Error(`The imported identity for ${entry.title} conflicts with this library.`);
    }

    const next = mergeLibraryEntry(previous, entry);
    if (previous.slug !== next.slug && slugs.get(previous.slug) === index) {
      slugs.delete(previous.slug);
    }
    merged[index] = next;
    if (next.anilistId) anilistIds.set(next.anilistId, index);
    slugs.set(next.slug, index);
  }
  return merged;
}

export function findLibraryEntryIndex(
  entries: readonly LibraryEntry[],
  anilistId?: number,
  subspleaseSlug?: string
): number {
  if (anilistId) {
    const index = entries.findIndex((entry) => entry.anilistId === anilistId);
    if (index >= 0) return index;
  }
  return subspleaseSlug ? entries.findIndex((entry) => entry.slug === subspleaseSlug) : -1;
}

export function libraryEntryMatches(
  entry: LibraryEntry,
  anilistId?: number,
  subspleaseSlug?: string
): boolean {
  return findLibraryEntryIndex([entry], anilistId, subspleaseSlug) === 0;
}

function airingFields(
  previous: LibraryEntry | undefined,
  availableEpisodes: string[],
  metadata: { status?: string; episodes?: number; endDate?: AniListDate; nextAiringEpisode?: { airingAt: number } },
  now: string
) {
  const reportedStatus = optionalString(metadata.status);
  const status = reportedStatus ?? previous?.status;
  const episodeCount = optionalId(metadata.episodes) ?? previous?.episodeCount;
  const complete = isSeriesComplete({ status, episodeCount, availableEpisodes });
  const justEnded = previous?.status === 'RELEASING' && !isSeriesComplete(previous);
  const finishedAt = complete && (status === 'FINISHED' || status === 'RELEASING')
    ? airingDateTimestamp(metadata.endDate) ?? previous?.finishedAt ??
      (justEnded ? airingTimestamp(Math.floor(Date.parse(now) / 1000)) : undefined)
    : undefined;
  const nextAiringAt = !complete && status === 'RELEASING'
    ? airingTimestamp(metadata.nextAiringEpisode?.airingAt) ?? previous?.nextAiringAt
    : undefined;
  return { status, episodeCount, finishedAt, nextAiringAt };
}

export function syncLibrarySeason(
  entries: LibraryEntry[],
  shows: readonly AniListSeasonShow[],
  now = new Date().toISOString()
): LibraryEntry[] {
  const byId = new Map(shows.map((show) => [show.id, show]));
  let changed = false;
  const result = entries.map((entry) => {
    const show = entry.anilistId && byId.get(entry.anilistId);
    if (!show || !show.status) return entry;
    if (entry.status === 'FINISHED' && show.status !== 'FINISHED') return entry;
    if (entry.status === 'RELEASING' && show.status === 'NOT_YET_RELEASED') return entry;
    const next = {
      ...entry,
      malId: myAnimeListId(show.idMal) ?? entry.malId,
      ...airingFields(entry, entry.availableEpisodes, show, now)
    };
    if (deepEqual(entry, next)) return entry;
    changed = true;
    return next;
  });
  return changed ? result : entries;
}

export function entryFromShow(
  details: SubsPleaseShowResponse,
  scheduleShow: SubsPleaseScheduleShow,
  day?: DayName,
  previous?: LibraryEntry,
  now = new Date().toISOString()
): LibraryEntry {
  const availableEpisodes = sortEpisodeNumbers(
    unique([
      ...(details.providerWarnings?.length ? previous?.availableEpisodes ?? [] : []),
      ...Object.values(details.episode ?? {}).map((release) => release.episode)
    ])
  );
  const anilistId = details.metadata_id ?? scheduleShow.anilist_id ?? previous?.anilistId;
  return {
    anilistId,
    malId: myAnimeListId(details.mal_id) ?? (previous?.anilistId === anilistId ? previous?.malId : undefined),
    slug: details.slug || scheduleShow.page,
    subspleaseId:
      details.subsplease_id ?? scheduleShow.subsplease_id ?? previous?.subspleaseId,
    title:
      previous && !details.metadata_id
        ? previous.title
        : details.title || scheduleShow.title,
    imageUrl:
      previous && !details.metadata_id
        ? previous.imageUrl
        : details.image_url || scheduleShow.image_url,
    bannerImageUrl: details.banner_image_url ?? previous?.bannerImageUrl,
    synopsis:
      previous && !details.metadata_id
        ? previous.synopsis ?? details.synopsis
        : details.synopsis || previous?.synopsis,
    genres: details.genres ?? previous?.genres,
    year: details.year ?? previous?.year,
    averageScore: optionalScore(details.average_score) ?? previous?.averageScore,
    trailer: details.trailer ?? previous?.trailer,
    metadataId: details.metadata_id ?? scheduleShow.anilist_id ?? previous?.metadataId,
    following: previous?.following ?? true,
    libraryDismissed: previous?.libraryDismissed,
    discoveryVerdict: previous?.discoveryVerdict,
    checkedAt: previous?.checkedAt,
    day: day ?? previous?.day,
    airingTime: scheduleShow.time || previous?.airingTime,
    ...airingFields(previous, availableEpisodes, {
      status: details.status,
      episodes: details.episode_count,
      endDate: details.end_date,
      nextAiringEpisode: details.next_airing_episode
    }, now),
    availableEpisodes,
    watchedEpisodes: previous?.watchedEpisodes ?? [],
    resumePoint: previous?.resumePoint,
    addedAt: previous?.addedAt ?? now,
    updatedAt: now
  };
}

export function entryFromDiscovery(
  details: SubsPleaseShowResponse,
  scheduleShow: SubsPleaseScheduleShow,
  verdict: DiscoveryVerdict,
  day?: DayName,
  previous?: LibraryEntry,
  now = new Date().toISOString()
): LibraryEntry {
  const entry = entryFromShow(details, scheduleShow, day, previous, now);
  return {
    ...entry,
    following: verdict === 'love' || previous?.following === true,
    libraryDismissed: verdict === 'love' ? false : previous?.libraryDismissed,
    discoveryVerdict: verdict,
    checkedAt: now
  };
}

export function watchedCount(entry: LibraryEntry): number {
  const available = new Set(entry.availableEpisodes);
  return entry.watchedEpisodes.filter((episode) => available.has(episode)).length;
}

export function libraryProgress(entries: readonly LibraryEntry[]) {
  let watched = 0;
  let remaining = 0;
  for (const entry of entries) {
    if (!entry.following) continue;
    watched += entry.watchedEpisodes.length;
    remaining += entry.availableEpisodes.length - watchedCount(entry);
  }
  return { watched, remaining, total: watched + remaining };
}

export function firstUnwatchedEpisode(
  availableEpisodes: string[],
  watchedEpisodes: readonly string[] = []
): string | undefined {
  const watched = new Set(watchedEpisodes);
  return sortEpisodeNumbers(availableEpisodes).find((episode) => !watched.has(episode));
}

export function nextUnwatchedEpisode(entry: LibraryEntry): string | undefined {
  return firstUnwatchedEpisode(entry.availableEpisodes, entry.watchedEpisodes);
}

export function isSeriesComplete(entry: Pick<LibraryEntry, 'status' | 'episodeCount' | 'availableEpisodes'>): boolean {
  return entry.status === 'FINISHED' || entry.status === 'CANCELLED' ||
    Boolean(entry.episodeCount && entry.availableEpisodes.length >= entry.episodeCount);
}

export function canMarkSeriesWatched(status: string | undefined, count: number | undefined, available = 0): boolean {
  const total = count ?? available;
  if (!Number.isSafeInteger(total) || total < 1 || total > MAX_EPISODES_PER_ENTRY) return false;
  return status === 'FINISHED' || (status === 'RELEASING' && !!count && available >= count);
}

export type LibrarySection = 'watching' | 'backlog' | 'completed';

export function librarySection(entry: LibraryEntry): LibrarySection | undefined {
  if (!entry.following) {
    return entry.discoveryVerdict === 'love' || entry.discoveryVerdict === 'maybe'
      ? 'backlog'
      : undefined;
  }
  if (!entry.watchedEpisodes.length) return 'backlog';
  if (
    !isSeriesComplete(entry) ||
    (entry.status === 'FINISHED' && entry.episodeCount && entry.watchedEpisodes.length < entry.episodeCount)
  ) {
    return 'watching';
  }
  return nextUnwatchedEpisode(entry) ? 'watching' : 'completed';
}

export function libraryAiringBadge(entry: LibraryEntry, now = Date.now(), scheduled?: ReadonlySet<string>) {
  if (!entry.status && scheduled?.has(entry.slug) && !isSeriesComplete(entry)) return 'Airing';
  const status = entry.status === 'RELEASING' && isSeriesComplete(entry) ? 'FINISHED' : entry.status;
  return airingBadge(status, entry.finishedAt, now);
}

export function watchingShows(
  entries: readonly LibraryEntry[], now = Date.now(), scheduled?: ReadonlySet<string>
): LibraryEntry[] {
  const airing: LibraryEntry[] = [];
  const other: LibraryEntry[] = [];
  for (const entry of entries) {
    if (librarySection(entry) !== 'watching') continue;
    (libraryAiringBadge(entry, now, scheduled) ? airing : other).push(entry);
  }
  return [...airing, ...other];
}

export function isCaughtUp(entry: LibraryEntry): boolean {
  return entry.following && entry.availableEpisodes.length > 0 &&
    !isSeriesComplete(entry) &&
    (entry.status === undefined || entry.status === 'RELEASING') &&
    watchedCount(entry) === entry.availableEpisodes.length;
}

export function resumePosition(entry: LibraryEntry | undefined, episode: string): number {
  const point = entry ? activeResumePoint(entry.resumePoint, entry.watchedEpisodes) : undefined;
  return point?.episode === episode ? point.position : 0;
}

export function lastUnfinishedEntry(entries: readonly LibraryEntry[]): LibraryEntry | undefined {
  let latest: LibraryEntry | undefined;
  for (const entry of entries) {
    if (!activeResumePoint(entry.resumePoint, entry.watchedEpisodes)) continue;
    if (!latest || entry.resumePoint!.updatedAt > latest.resumePoint!.updatedAt) latest = entry;
  }
  return latest;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => deepEqual(item, right[index]))
    );
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...keys].every((key) => deepEqual(left[key], right[key]));
  }
  return false;
}

export interface LibraryIdentity {
  anilistId?: number;
  slug: string;
}

function showIdentity(
  details: SubsPleaseShowResponse,
  show: SubsPleaseScheduleShow
): LibraryIdentity {
  return {
    anilistId: details.metadata_id ?? show.anilist_id,
    slug: details.slug || show.page
  };
}

function keepIdentity(
  entries: LibraryEntry[],
  index: number,
  next: LibraryEntry
): LibraryEntry {
  const previous = entries[index];
  const slugTaken = entries.some(
    (entry, entryIndex) => entryIndex !== index && entry.slug === next.slug
  );
  const idTaken =
    next.anilistId !== undefined &&
    entries.some(
      (entry, entryIndex) => entryIndex !== index && entry.anilistId === next.anilistId
    );
  return {
    ...next,
    slug: slugTaken ? previous.slug : next.slug,
    anilistId: previous.anilistId ?? (idTaken ? undefined : next.anilistId),
    metadataId: previous.metadataId ?? (idTaken ? undefined : next.metadataId)
  };
}

function replaceAt(entries: LibraryEntry[], index: number, next: LibraryEntry): LibraryEntry[] {
  const result = [...entries];
  result[index] = next;
  return result;
}

export function syncLibraryShow(
  entries: LibraryEntry[],
  details: SubsPleaseShowResponse,
  show: SubsPleaseScheduleShow,
  day?: DayName,
  now = new Date().toISOString()
): LibraryEntry[] {
  const identity = showIdentity(details, show);
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  const previous = entries[index];
  const next = {
    ...keepIdentity(entries, index, entryFromShow(details, show, day, previous, now)),
    updatedAt: previous.updatedAt
  };
  return deepEqual(previous, next) ? entries : replaceAt(entries, index, next);
}

export function followSharedSeries(
  entries: LibraryEntry[],
  series: Pick<LibraryEntry, 'slug' | 'anilistId' | 'title' | 'imageUrl'> & { episode?: string },
  details?: SubsPleaseShowResponse,
  now = new Date().toISOString()
): LibraryEntry[] {
  const { anilistId, slug, title, imageUrl } = series;
  if (!subspleaseSlug(slug) || (anilistId !== undefined && !optionalId(anilistId))) return entries;
  const index = findLibraryEntryIndex(entries, anilistId, slug);
  const existing = entries[index];
  if (existing) {
    if (existing.following || (anilistId && existing.anilistId && existing.anilistId !== anilistId)) return entries;
    return replaceAt(entries, index, { ...existing, following: true, libraryDismissed: false, updatedAt: now });
  }
  if (entries.length >= MAX_LIBRARY_ENTRIES) return entries;
  if (details) {
    if (anilistId && details.metadata_id && anilistId !== details.metadata_id) return entries;
    if (findLibraryEntryIndex(entries, details.metadata_id, details.slug) >= 0) return entries;
    return [...entries, entryFromShow(details, { title, page: slug, image_url: imageUrl, time: '', anilist_id: anilistId }, undefined, undefined, now)];
  }
  return [...entries, {
    slug, title, imageUrl, anilistId, following: true, watchedEpisodes: [],
    availableEpisodes: series.episode ? [series.episode] : [], addedAt: now, updatedAt: now
  }];
}

export function toggleLibraryShow(
  entries: LibraryEntry[],
  details: SubsPleaseShowResponse,
  show: SubsPleaseScheduleShow,
  day?: DayName,
  now = new Date().toISOString()
): LibraryEntry[] {
  const identity = showIdentity(details, show);
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (index < 0) return [...entries, entryFromShow(details, show, day, undefined, now)];
  const existing = entries[index];
  if (existing.following) {
    if (!existing.discoveryVerdict) return entries.filter((_, entryIndex) => entryIndex !== index);
    return replaceAt(entries, index, {
      ...existing,
      following: false,
      libraryDismissed: true,
      updatedAt: now
    });
  }
  return replaceAt(entries, index, {
    ...keepIdentity(entries, index, entryFromShow(details, show, day, existing, now)),
    following: true,
    libraryDismissed: false,
    updatedAt: now
  });
}

export function applyDiscoveryVerdict(
  entries: LibraryEntry[],
  details: SubsPleaseShowResponse,
  show: SubsPleaseScheduleShow,
  day: DayName | undefined,
  verdict?: DiscoveryVerdict,
  now = new Date().toISOString()
): LibraryEntry[] {
  const identity = showIdentity(details, show);
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (!verdict) {
    if (index < 0) return entries;
    const existing = entries[index];
    if (!existing.following) return entries.filter((_, entryIndex) => entryIndex !== index);
    return replaceAt(entries, index, {
      ...existing,
      discoveryVerdict: undefined,
      checkedAt: undefined,
      updatedAt: now
    });
  }
  if (index < 0) {
    return [...entries, entryFromDiscovery(details, show, verdict, day, undefined, now)];
  }
  const next = keepIdentity(
    entries,
    index,
    entryFromDiscovery(details, show, verdict, day, entries[index], now)
  );
  return replaceAt(entries, index, { ...next, updatedAt: now });
}

export function setEpisodeWatched(
  entries: LibraryEntry[],
  identity: LibraryIdentity,
  episode: string,
  watched: boolean,
  now = new Date().toISOString()
): LibraryEntry[] {
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  const entry = entries[index];
  if (entry.watchedEpisodes.includes(episode) === watched) return entries;
  const watchedEpisodes = watched
    ? [...entry.watchedEpisodes, episode]
    : entry.watchedEpisodes.filter((value) => value !== episode);
  return replaceAt(entries, index, withWatchedEpisodes(entry, watchedEpisodes, now));
}

export function markSeriesWatched(
  entries: LibraryEntry[],
  details: SubsPleaseShowResponse,
  show: SubsPleaseScheduleShow,
  day?: DayName,
  now = new Date().toISOString()
): LibraryEntry[] {
  const { anilistId, slug } = showIdentity(details, show);
  if (!validCatalogId(anilistId) || !subspleaseSlug(slug) || (show.anilist_id && anilistId !== show.anilist_id)) {
    throw new Error('The identity of this series could not be verified.');
  }
  const index = findLibraryEntryIndex(entries, anilistId, slug);
  const previous = entries[index];
  if (previous?.anilistId && previous.anilistId !== anilistId) {
    throw new Error('A different series in your library uses this provider page.');
  }
  if (previous && librarySection(previous) === 'completed') return entries;
  if (!previous && entries.length >= MAX_LIBRARY_ENTRIES) throw new Error('Your library is full.');

  const entry = entryFromShow(details, show, day, previous, now);
  if (!entry.imageUrl && previous) entry.imageUrl = previous.imageUrl;
  if (!entry.availableEpisodes.length && previous) entry.availableEpisodes = previous.availableEpisodes;
  if (!canMarkSeriesWatched(entry.status, entry.episodeCount, entry.availableEpisodes.length)) {
    throw new Error('The full episode list is not yet known for this series.');
  }
  const watched = new Map<string, string>();
  for (const label of [...entry.watchedEpisodes, ...entry.availableEpisodes]) {
    watched.set(episodeNumberKey(label), label);
  }
  const count = entry.episodeCount ?? 0;
  if (entry.availableEpisodes.length < count) {
    for (let episode = 1; episode <= count; episode++) {
      const key = String(episode);
      if (!watched.has(key)) watched.set(key, key);
    }
  }
  if (watched.size > MAX_EPISODES_PER_ENTRY) throw new Error('This series has too many episodes to save.');
  const completed: LibraryEntry = {
    ...entry,
    following: true,
    libraryDismissed: false,
    watchedEpisodes: sortEpisodeNumbers([...watched.values()]),
    resumePoint: undefined
  };
  if (!previous) return [...entries, completed];
  return replaceAt(entries, index, keepIdentity(entries, index, completed));
}

function withWatchedEpisodes(
  entry: LibraryEntry,
  watchedEpisodes: string[],
  now: string
): LibraryEntry {
  return {
    ...entry,
    watchedEpisodes,
    resumePoint: activeResumePoint(entry.resumePoint, watchedEpisodes),
    updatedAt: now
  };
}

export function toggleEpisodeWatched(
  entries: LibraryEntry[],
  identity: LibraryIdentity,
  episode: string,
  now = new Date().toISOString()
): LibraryEntry[] {
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  return setEpisodeWatched(
    entries,
    identity,
    episode,
    !entries[index].watchedEpisodes.includes(episode),
    now
  );
}

export function setEpisodeProgress(
  entries: LibraryEntry[],
  identity: LibraryIdentity,
  progressCount: number,
  now = new Date().toISOString()
): LibraryEntry[] {
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  const entry = entries[index];
  const count = Math.min(Math.max(Math.round(progressCount), 0), entry.availableEpisodes.length);
  const watchedEpisodes = sortEpisodeNumbers(entry.availableEpisodes).slice(0, count);
  if (deepEqual(watchedEpisodes, entry.watchedEpisodes)) return entries;
  return replaceAt(entries, index, withWatchedEpisodes(entry, watchedEpisodes, now));
}

export function setResumePoint(
  entries: LibraryEntry[],
  identity: LibraryIdentity,
  episode: string,
  position: number,
  duration: number,
  now = new Date().toISOString()
): LibraryEntry[] {
  const index = findLibraryEntryIndex(entries, identity.anilistId, identity.slug);
  if (index < 0 || !Number.isFinite(position) || position < RESUME_MIN_SECONDS) return entries;
  const entry = entries[index];
  if (entry.watchedEpisodes.includes(episode)) return entries;
  const knownDuration = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : undefined;
  if (knownDuration && position / knownDuration >= WATCHED_PROGRESS_RATIO) return entries;
  const seconds = Math.floor(position);
  const previous = entry.resumePoint;
  if (
    previous?.episode === episode &&
    previous.position === seconds &&
    previous.duration === knownDuration
  ) {
    return entries;
  }
  const point: EpisodeResumePoint = knownDuration
    ? { episode, position: seconds, duration: knownDuration, updatedAt: now }
    : { episode, position: seconds, updatedAt: now };
  return replaceAt(entries, index, { ...entry, resumePoint: point, updatedAt: now });
}
