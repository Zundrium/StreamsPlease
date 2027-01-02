import type { DayName, ScheduleShow, ShowDetails } from '$lib/catalog/types';
import type { DiscoveryVerdict, LibraryEntry } from '$lib/library/types';
import { MAX_LIBRARY_ENTRIES } from '$lib/library/limits';
import { matchLibrarySeries, matchLibraryShow, keepIdentity, replaceAt } from '$lib/library/identity';
import { deepEqual } from '$lib/shared/equality';
import { optionalId, pageSlug } from '$lib/library/validation';
import { entryFromShow, entryFromDiscovery } from '$lib/library/metadata';

type SharedSeries = Pick<LibraryEntry, 'slug' | 'anilistId' | 'title' | 'imageUrl'> & { episode?: string; movie?: boolean };

export function syncLibraryShow(
  entries: LibraryEntry[], details: ShowDetails, show: ScheduleShow,
  day?: DayName, now = new Date().toISOString()
): LibraryEntry[] {
  const { index } = matchLibraryShow(entries, details, show);
  if (index < 0) return entries;
  const previous = entries[index];
  const next = {
    ...keepIdentity(entries, index, entryFromShow(details, show, day, previous, now)),
    updatedAt: previous.updatedAt
  };
  return deepEqual(previous, next) ? entries : replaceAt(entries, index, next);
}

function newSharedEntry(
  series: SharedSeries, details: ShowDetails | undefined, now: string
): LibraryEntry {
  const { anilistId, slug, title, imageUrl } = series;
  if (details) {
    const show = { title, page: slug, image_url: imageUrl, time: '', anilist_id: anilistId };
    return entryFromShow(details, show, undefined, undefined, now);
  }
  return {
    slug, title, imageUrl, anilistId, following: true, watchedEpisodes: [],
    availableEpisodes: series.episode ? [series.episode] : [], addedAt: now, updatedAt: now,
    ...(series.movie ? { episodeCount: 1 } : {})
  };
}

function followExisting(entries: LibraryEntry[], index: number, now: string) {
  const existing = entries[index];
  if (existing.following) return entries;
  return replaceAt(entries, index, { ...existing, following: true, libraryDismissed: false, updatedAt: now });
}

function canAddSharedShow(entries: LibraryEntry[], anilistId: number | undefined, details: ShowDetails) {
  if (anilistId && details.metadata_id && anilistId !== details.metadata_id) return false;
  const match = matchLibrarySeries(entries, details.metadata_id, details.slug);
  return !match.entry && !match.conflict;
}

export function followSharedSeries(
  entries: LibraryEntry[], series: SharedSeries, details?: ShowDetails, now = new Date().toISOString()
): LibraryEntry[] {
  const { anilistId, slug } = series;
  if (!pageSlug(slug) || (anilistId !== undefined && !optionalId(anilistId))) return entries;
  const { index, conflict } = matchLibrarySeries(entries, anilistId, slug);
  if (conflict) return entries;
  if (index >= 0) return followExisting(entries, index, now);
  if (entries.length >= MAX_LIBRARY_ENTRIES) return entries;
  if (details && !canAddSharedShow(entries, anilistId, details)) return entries;
  return [...entries, newSharedEntry(series, details, now)];
}

function unfollow(entries: LibraryEntry[], index: number, now: string) {
  const existing = entries[index];
  if (!existing.discoveryVerdict) return entries.filter((_, position) => position !== index);
  return replaceAt(entries, index, { ...existing, following: false, libraryDismissed: true, updatedAt: now });
}

export function toggleLibraryShow(
  entries: LibraryEntry[], details: ShowDetails, show: ScheduleShow,
  day?: DayName, now = new Date().toISOString()
): LibraryEntry[] {
  const { index, conflict } = matchLibraryShow(entries, details, show);
  if (conflict) return entries;
  if (index < 0) return [...entries, entryFromShow(details, show, day, undefined, now)];
  const existing = entries[index];
  if (existing.following) return unfollow(entries, index, now);
  return replaceAt(entries, index, {
    ...keepIdentity(entries, index, entryFromShow(details, show, day, existing, now)),
    following: true, libraryDismissed: false, updatedAt: now
  });
}

function clearVerdict(entries: LibraryEntry[], index: number, now: string) {
  if (index < 0) return entries;
  const existing = entries[index];
  if (!existing.following) return entries.filter((_, position) => position !== index);
  return replaceAt(entries, index, {
    ...existing, discoveryVerdict: undefined, checkedAt: undefined, updatedAt: now
  });
}

export function applyDiscoveryVerdict(
  entries: LibraryEntry[], details: ShowDetails, show: ScheduleShow,
  day: DayName | undefined, verdict?: DiscoveryVerdict, now = new Date().toISOString()
): LibraryEntry[] {
  const { index, conflict } = matchLibraryShow(entries, details, show);
  if (conflict) return entries;
  if (!verdict) return clearVerdict(entries, index, now);
  const next = entryFromDiscovery(details, show, verdict, day, entries[index], now);
  if (index < 0) return [...entries, next];
  return replaceAt(entries, index, keepIdentity(entries, index, next));
}
