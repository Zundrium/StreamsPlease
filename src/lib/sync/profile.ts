import { sortEpisodeNumbers } from '$lib/library/episode-order';
import { MAX_LIBRARY_ENTRIES } from '$lib/library/limits';
import type { SharedProfiles } from '$lib/library/profiles.svelte';
import type { LibraryEntry } from '$lib/library/types';
import { cleanRating, MAX_RATINGS, RatingIndex, type PersonalRating } from '$lib/ratings/model';
import { normalizeSettings } from '$lib/settings/preferences';
import { friendId } from '$lib/social/codes';
import type { Friend } from '$lib/social/types';
import {
  FORMAT, PREFERENCES, profilePreferences, ratingKey, requireValid, sanitize, seriesKey, validateCounts,
  type Change, type ProfileData, type ProfileDocument, type ProfileList, type ProfileRecord, type Series
} from './profile-format';
import { latestFirst, mergeProfiles } from './profile-merge';

export {
  parseProfile, profilePreferences, profileToken, serializeProfile, type ProfileData, type ProfileDocument
} from './profile-format';
export { mergeProfiles } from './profile-merge';

function record<T>(
  previous: Change<T>[], current: Map<string, T>, by: string, at: number, removed: T,
  equal: (a: T, b: T) => boolean = (a, b) => JSON.stringify(a) === JSON.stringify(b)
): Change<T>[] {
  const result = previous.map((entry) => {
    const value = current.has(entry.key) ? current.get(entry.key)! : removed;
    current.delete(entry.key);
    if (equal(entry.value, value)) return entry;
    return { key: entry.key, at: Math.max(at, entry.at + 1), by, value };
  });
  for (const [key, value] of current) result.push({ key, at, by, value });
  return result;
}

function recordFriends(
  previous: ProfileDocument['friends'], friends: Friend[] | undefined, by: string, at: number
): Pick<ProfileDocument, 'friends'> {
  if (!friends) return previous ? { friends: previous } : {};
  const current = new Map<string, Friend | null>(friends.map((friend) => [friendId(friend.code), friend]));
  // Each device learns names and relays itself, so only adding or removing a friend counts as a change.
  return { friends: record(previous ?? [], current, by, at, null, (a, b) => Boolean(a) === Boolean(b)) };
}

function unchanged(old: Series, entry: LibraryEntry, episodes: Change<boolean>[]): boolean {
  return old.updatedAt === entry.updatedAt && old.following === entry.following &&
    old.discoveryVerdict === entry.discoveryVerdict && old.libraryDismissed === entry.libraryDismissed &&
    JSON.stringify(old.resumePoint) === JSON.stringify(entry.resumePoint) &&
    episodes.every((item, i) => old.episodes[i] === item);
}

function captureSeries(old: Series | null | undefined, entry: LibraryEntry, by: string, now: number): Series {
  const watched = new Map(entry.watchedEpisodes.map((ep) => [ep, true]));
  const episodes = record(old?.episodes ?? [], watched, by, now, false);
  if (old && unchanged(old, entry, episodes)) return old;
  const { watchedEpisodes, ...series } = sanitize(entry);
  return { ...series, episodes };
}

function captureLibrary(
  previous: ProfileDocument['library'], entries: LibraryEntry[], by: string, now: number
): ProfileDocument['library'] {
  const before = new Map(previous.map(({ key, value }) => [key, value]));
  const library = new Map<string, Series | null>();
  for (const entry of entries) {
    const key = seriesKey(entry);
    library.set(key, captureSeries(before.get(key), entry, by, now));
  }
  return record(previous, library, by, now, null, (a, b) => a === b);
}

function initialLibrary(rows: ProfileDocument['library']): ProfileDocument['library'] {
  return rows.map((item) => {
    if (!item.value) return item;
    const at = Math.max(0, Date.parse(item.value.updatedAt) || 0);
    return { ...item, at, value: { ...item.value, episodes: item.value.episodes.map((ep) => ({ ...ep, at })) } };
  });
}

function initialProfile(document: ProfileDocument): ProfileDocument {
  const initial = { ...document, library: initialLibrary(document.library) };
  return mergeProfiles(initial, initial);
}

function recordProfiles(
  previous: ProfileList['list'], profiles: SharedProfiles['list'], by: string, at: number
): ProfileList['list'] {
  const before = new Map(previous.map(({ key, value }) => [key, value]));
  const current = new Map<string, ProfileRecord | null>();
  for (const { id, name, color, library } of profiles) {
    const old = before.get(id);
    if (old === null) continue;
    const rows = captureLibrary(old?.library ?? [], library, by, at);
    current.set(id, { name, color, library: old ? rows : initialLibrary(rows) });
  }
  const latest = new Map(current);
  const same = (a: ProfileRecord | null, b: ProfileRecord | null) => a?.name === b?.name && a?.color === b?.color;
  return record(previous, current, by, at, null, same).map((row) => ({ ...row, value: latest.get(row.key) ?? null }));
}

function captureProfiles(
  previous: ProfileList | undefined, profiles: SharedProfiles | undefined, by: string, at: number
): Pick<ProfileDocument, 'profiles'> {
  if (!profiles || (!previous && !profiles.enabled && !profiles.list.length)) return previous ? { profiles: previous } : {};
  const { enabled, list } = profiles;
  const choice = new Map(enabled || previous?.enabled.length ? [['enabled', enabled]] : []);
  return { profiles: {
    enabled: record(previous?.enabled ?? [], choice, by, at, false),
    list: recordProfiles(previous?.list ?? [], list, by, at)
  } };
}

export function captureProfile(
  previous: ProfileDocument | undefined, data: ProfileData, id: string, by: string, now: number
): ProfileDocument {
  const library = captureLibrary(previous?.library ?? [], data.library, by, now);
  const ratings = new Map(data.ratings.map((rating) => [ratingKey(rating), cleanRating(rating) ?? null]));
  const preferences = new Map(PREFERENCES.map((key) => [key, data.preferences[key]]));
  const document: ProfileDocument = {
    format: FORMAT, version: 1, id, library,
    ratings: record(previous?.ratings ?? [], ratings, by, now, null),
    preferences: record(previous?.preferences ?? [], preferences, by, now, undefined),
    ...recordFriends(previous?.friends, data.friends, by, now), ...captureProfiles(previous?.profiles, data.profiles, by, now)
  };
  validateCounts(document);
  return previous ? document : initialProfile(document);
}

function materializeSeries({ episodes, ...series }: Series, current?: LibraryEntry): LibraryEntry {
  const watchedEpisodes = sortEpisodeNumbers(episodes.filter((ep) => ep.value).map((ep) => ep.key));
  const entry = current?.updatedAt === series.updatedAt ? {
    ...current,
    following: series.following,
    discoveryVerdict: series.discoveryVerdict,
    libraryDismissed: series.libraryDismissed,
    resumePoint: series.resumePoint
  } : series;
  const resumePoint = entry.resumePoint && !watchedEpisodes.includes(entry.resumePoint.episode) ? entry.resumePoint : undefined;
  return { ...entry, watchedEpisodes, resumePoint };
}

function materializeLibrary(rows: ProfileDocument['library'], existing: LibraryEntry[]): LibraryEntry[] {
  const local = new Map(existing.map((entry) => [seriesKey(entry), entry]));
  const library: LibraryEntry[] = [];
  const slugs = new Set<string>();
  for (const { key, value } of rows) {
    if (!value) continue;
    const entry = materializeSeries(value, local.get(key));
    requireValid(!slugs.has(entry.slug));
    slugs.add(entry.slug);
    library.push(entry);
  }
  return library;
}

function materializeRatings(rows: ProfileDocument['ratings']): PersonalRating[] {
  const ratings: PersonalRating[] = [];
  const index = new RatingIndex();
  for (const { value } of [...rows].sort(latestFirst)) {
    if (!value) continue;
    requireValid(!index.conflicts(value));
    if (index.find(value)) continue;
    ratings.push(value);
    index.add(value);
  }
  return ratings;
}

function materializeProfiles({ enabled, list }: ProfileList, existing: SharedProfiles['list']): SharedProfiles {
  const local = new Map(existing.map(({ id, library }) => [id, library]));
  const profiles = list.flatMap(({ key, value }) => {
    if (!value) return [];
    const library = materializeLibrary(value.library, local.get(key) ?? []);
    requireValid(library.length <= MAX_LIBRARY_ENTRIES);
    return [{ id: key, name: value.name, color: value.color, library }];
  });
  return { enabled: enabled.some(({ value }) => value), list: profiles };
}

export function materializeProfile(
  document: ProfileDocument, existing: LibraryEntry[], others: SharedProfiles['list'] = []
): ProfileData {
  const library = materializeLibrary(document.library, existing);
  const ratings = materializeRatings(document.ratings);
  requireValid(library.length <= MAX_LIBRARY_ENTRIES && ratings.length <= MAX_RATINGS);
  const prefs = Object.fromEntries(document.preferences.map(({ key, value }) => [key, value]));
  const preferences = profilePreferences(normalizeSettings(prefs), prefs.prompt !== false);
  const friends = document.friends?.flatMap(({ value }) => value ?? []);
  const profiles = document.profiles && materializeProfiles(document.profiles, others);
  return { library, ratings, preferences, ...(friends ? { friends } : {}), ...(profiles ? { profiles } : {}) };
}
