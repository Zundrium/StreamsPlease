import { validCatalogId } from '$lib/catalog/guards';
import { episodeNumberKey } from '$lib/catalog/episode-metadata';
import type { DayName, ScheduleShow, ShowDetails } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';
import { MAX_LIBRARY_ENTRIES, MAX_EPISODES_PER_ENTRY } from '$lib/library/limits';
import {
  matchLibrarySeries,
  type LibraryIdentity,
  showIdentity,
  keepIdentity,
  replaceAt
} from '$lib/library/identity';
import { deepEqual } from '$lib/shared/equality';
import { sortEpisodeNumbers } from '$lib/library/episode-order';
import { activeResumePoint, hasEpisode, savedEpisode } from '$lib/library/resume';
import { canMarkSeriesWatched, librarySection } from '$lib/library/selectors';
import { pageSlug } from '$lib/library/validation';
import { entryFromShow } from '$lib/library/metadata';

export function setEpisodeWatched(
  entries: LibraryEntry[], identity: LibraryIdentity, episode: string, watched: boolean,
  now = new Date().toISOString()
): LibraryEntry[] {
  const { index } = matchLibrarySeries(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  const entry = entries[index];
  const label = savedEpisode(entry, episode);
  const unchanged = watched ? entry.watchedEpisodes.includes(label) : !hasEpisode(entry.watchedEpisodes, label);
  if (unchanged) return entries;
  const others = entry.watchedEpisodes.filter(value => !hasEpisode([label], value));
  return replaceAt(entries, index, withWatchedEpisodes(entry, watched ? [...others, label] : others, now));
}

function episodesThrough(entry: LibraryEntry, episode: string) {
  const label = savedEpisode(entry, episode);
  const last = Number(episodeNumberKey(label));
  const earlier = entry.availableEpisodes.filter(value => Number(episodeNumberKey(value)) < last);
  return new Map([...earlier, label].map(value => [episodeNumberKey(value), value]));
}

export function finishEpisode(
  entries: LibraryEntry[], identity: LibraryIdentity, episode: string, now = new Date().toISOString()
): LibraryEntry[] {
  const { index, entry } = matchLibrarySeries(entries, identity.anilistId, identity.slug);
  if (!entry) return entries;
  const finished = episodesThrough(entry, episode);
  const others = entry.watchedEpisodes.filter(value => !finished.has(episodeNumberKey(value)));
  const watchedEpisodes = sortEpisodeNumbers([...others, ...finished.values()]);
  const unchanged = watchedEpisodes.length === entry.watchedEpisodes.length &&
    watchedEpisodes.every(value => entry.watchedEpisodes.includes(value));
  return unchanged ? entries : replaceAt(entries, index, withWatchedEpisodes(entry, watchedEpisodes, now));
}

function verifiedIndex(entries: LibraryEntry[], details: ShowDetails, show: ScheduleShow) {
  const { anilistId, slug } = showIdentity(details, show);
  if (!validCatalogId(anilistId) || !pageSlug(slug) || (show.anilist_id && anilistId !== show.anilist_id)) {
    throw new Error('The identity of this series could not be verified.');
  }
  const { index, conflict } = matchLibrarySeries(entries, anilistId, slug);
  if (conflict) {
    throw new Error('A different series in your library uses this provider page.');
  }
  return index;
}

function allEpisodes(entry: LibraryEntry) {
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
  return sortEpisodeNumbers([...watched.values()]);
}

function completeSeries(entry: LibraryEntry, previous?: LibraryEntry): LibraryEntry {
  if (!entry.imageUrl && previous) entry.imageUrl = previous.imageUrl;
  if (!entry.availableEpisodes.length && previous) entry.availableEpisodes = previous.availableEpisodes;
  if (!canMarkSeriesWatched(entry.status, entry.episodeCount, entry.availableEpisodes.length)) {
    throw new Error('The full episode list is not yet known for this series.');
  }
  return {
    ...entry,
    following: true,
    libraryDismissed: false,
    watchedEpisodes: allEpisodes(entry),
    resumePoint: undefined
  };
}

export function markSeriesWatched(
  entries: LibraryEntry[], details: ShowDetails, show: ScheduleShow,
  day?: DayName, now = new Date().toISOString()
): LibraryEntry[] {
  const index = verifiedIndex(entries, details, show);
  const previous = entries[index];
  if (previous && librarySection(previous) === 'completed') return entries;
  if (!previous && entries.length >= MAX_LIBRARY_ENTRIES) throw new Error('Your library is full.');
  const completed = completeSeries(entryFromShow(details, show, day, previous, now), previous);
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
  entries: LibraryEntry[], identity: LibraryIdentity, episode: string, now = new Date().toISOString()
): LibraryEntry[] {
  const { index } = matchLibrarySeries(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  return setEpisodeWatched(entries, identity, episode, !hasEpisode(entries[index].watchedEpisodes, episode), now);
}

export function setEpisodeProgress(
  entries: LibraryEntry[],
  identity: LibraryIdentity,
  progressCount: number,
  now = new Date().toISOString()
): LibraryEntry[] {
  const { index } = matchLibrarySeries(entries, identity.anilistId, identity.slug);
  if (index < 0) return entries;
  const entry = entries[index];
  const count = Math.min(Math.max(Math.round(progressCount), 0), entry.availableEpisodes.length);
  const watchedEpisodes = sortEpisodeNumbers(entry.availableEpisodes).slice(0, count);
  if (deepEqual(watchedEpisodes, entry.watchedEpisodes)) return entries;
  return replaceAt(entries, index, withWatchedEpisodes(entry, watchedEpisodes, now));
}
