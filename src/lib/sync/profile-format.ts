import { isRecord } from '$lib/shared/guards';
import { publicImage } from '$lib/shared/public-image';
import { parseLibraryProfile } from '$lib/library/local-storage';
import type { LibraryProfile } from '$lib/library/profile-types';
import type { SharedProfiles } from '$lib/library/profiles.svelte';
import { isLibraryBackupEntry, normalizeLibraryEntry } from '$lib/library/validation';
import { cleanRating, type PersonalRating } from '$lib/ratings/model';
import { normalizeSettings, type AppSettings } from '$lib/settings/preferences';
import { friendId, isDeviceId } from '$lib/social/codes';
import { parseFriend } from '$lib/social/protocol';
import type { Friend } from '$lib/social/types';
import type { LibraryEntry } from '$lib/library/types';

export const FORMAT = 'streamsplease-profile';
const INVALID = 'This profile file is incomplete or invalid. Your data has been kept.';
const TOKEN = /^[0-9a-f]{32}$/;
const SERIES = /^(?:a[1-9]\d{0,15}|s[a-z0-9-]{1,160})$/;
export const MAX_RECORDS = 20_000;
const LIMIT = 8_000_000;
export const PREFERENCES = [
  'preferredQuality', 'preferredSubtitleLanguage', 'torrentProviders', 'catalogProviderOrder', 'roomDisplayName', 'prompt'
] as const;
type Preference = typeof PREFERENCES[number];
type Preferences = Pick<AppSettings, Exclude<Preference, 'prompt'>> & { prompt: boolean };
export type ProfileData = {
  library: LibraryEntry[];
  ratings: PersonalRating[];
  preferences: Preferences;
  friends?: Friend[];
  profiles?: SharedProfiles;
};

export type Change<T> = { key: string; at: number; by: string; value: T };
export type Series = Omit<LibraryEntry, 'watchedEpisodes'> & { episodes: Change<boolean>[] };
export type ProfileRecord = Omit<LibraryProfile, 'id'> & { library: Change<Series | null>[] };
export type ProfileList = { enabled: Change<boolean>[]; list: Change<ProfileRecord | null>[] };
export type ProfileDocument = {
  format: typeof FORMAT;
  version: 1;
  id: string;
  library: Change<Series | null>[];
  ratings: Change<PersonalRating | null>[];
  preferences: Change<Preferences[Preference]>[];
  friends?: Change<Friend | null>[];
  profiles?: ProfileList;
};

export function profileToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function profilePreferences(settings: AppSettings, prompt: boolean): Preferences {
  const { preferredQuality, preferredSubtitleLanguage, torrentProviders, catalogProviderOrder, roomDisplayName } = settings;
  return { preferredQuality, preferredSubtitleLanguage, torrentProviders, catalogProviderOrder, roomDisplayName, prompt };
}

export function seriesKey(entry: LibraryEntry): string {
  return entry.anilistId ? 'a' + entry.anilistId : 's' + entry.slug;
}

export function ratingKey(rating: PersonalRating): string {
  return rating.anilistId ? 'a' + rating.anilistId : rating.malId ? 'm' + rating.malId : 's' + rating.slug;
}

export function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error(INVALID);
}

function safeImage(source: string | undefined): string | undefined {
  return source && source.length <= 2048 && publicImage(source) ? source : undefined;
}

export function sanitize(entry: LibraryEntry): LibraryEntry {
  const clean = normalizeLibraryEntry(entry, entry.updatedAt);
  requireValid(clean && clean.title.length <= 1024 && clean.availableEpisodes.length <= 10_000);
  requireValid(clean.availableEpisodes.every((ep) => ep.length <= 64 && !/\p{Cc}/u.test(ep)));
  requireValid(clean.episodeCount === undefined || (Number.isInteger(clean.episodeCount) && clean.episodeCount >= 0 && clean.episodeCount <= 99_999));
  clean.imageUrl = safeImage(clean.imageUrl) ?? '';
  clean.bannerImageUrl = safeImage(clean.bannerImageUrl);
  if (clean.trailer) {
    clean.trailer = /^[a-zA-Z0-9_-]{1,128}$/.test(clean.trailer.id) &&
      /^(youtube|dailymotion)$/i.test(clean.trailer.site)
      ? { ...clean.trailer, thumbnail: safeImage(clean.trailer.thumbnail) } : undefined;
  }
  return clean;
}

function readChanges<T>(
  rows: unknown, limit: number, parse: (key: string, value: unknown) => T
): Change<T>[] {
  requireValid(Array.isArray(rows) && rows.length <= limit);
  const keys = new Set<string>();
  return rows.map((row) => {
    requireValid(isRecord(row));
    const { key, at, by } = row;
    requireValid(typeof key === 'string' && !keys.has(key));
    requireValid(typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 && at <= 8_640_000_000_000_000);
    requireValid(typeof by === 'string' && TOKEN.test(by));
    keys.add(key);
    return { key, at, by, value: parse(key, row.value) };
  });
}

function readSeries(key: string, value: unknown): Series | null {
  requireValid(SERIES.test(key));
  if (value === null) return null;
  requireValid(isRecord(value) && Array.isArray(value.availableEpisodes));
  const episodes = readChanges(value.episodes, 10_000, (episode, watched) => {
    requireValid(episode.length > 0 && episode.length <= 64 && !/\p{Cc}/u.test(episode) && typeof watched === 'boolean');
    return watched;
  });
  const entry = { ...value, watchedEpisodes: [] };
  requireValid(isLibraryBackupEntry(entry));
  const normalized = normalizeLibraryEntry(entry, entry.updatedAt);
  requireValid(normalized && seriesKey(normalized) === key);
  const { watchedEpisodes, ...series } = sanitize(normalized);
  return { ...series, episodes };
}

function readRating(key: string, value: unknown): PersonalRating | null {
  requireValid(SERIES.test(key) || /^m[1-9]\d{0,9}$/.test(key));
  if (value === null) return null;
  const rating = cleanRating(value);
  requireValid(rating && ratingKey(rating) === key);
  return rating;
}

function readPreference(key: string, value: unknown): Preferences[Preference] {
  const preference = PREFERENCES.find((name) => name === key);
  requireValid(preference);
  if (preference === 'prompt') {
    requireValid(typeof value === 'boolean');
    return value;
  }
  const normalized = normalizeSettings({ [key]: value })[preference];
  requireValid(JSON.stringify(normalized) === JSON.stringify(value));
  return normalized;
}

function readFriend(key: string, value: unknown): Friend | null {
  requireValid(isDeviceId(key));
  if (value === null) return null;
  const friend = parseFriend(value);
  requireValid(friend && friendId(friend.code) === key);
  return friend;
}

function readEnabled(key: string, value: unknown): boolean {
  requireValid(key === 'enabled' && typeof value === 'boolean');
  return value;
}

function readProfile(key: string, value: unknown): ProfileRecord | null {
  requireValid(TOKEN.test(key));
  if (value === null) return null;
  requireValid(isRecord(value));
  const profile = parseLibraryProfile({ id: key, name: value.name, color: value.color });
  requireValid(profile);
  const { name, color } = profile;
  return { name, color, library: readChanges(value.library, MAX_RECORDS, readSeries) };
}

function readProfiles(value: unknown): ProfileList {
  requireValid(isRecord(value));
  return {
    enabled: readChanges(value.enabled, 1, readEnabled),
    list: readChanges(value.list, MAX_RECORDS, readProfile)
  };
}

function checkSize(source: string) {
  if (new TextEncoder().encode(source).byteLength > LIMIT) throw new Error('The profile is larger than 8 MB.');
}

function readDocument(source: string, expectedId: string): Record<string, unknown> {
  checkSize(source);
  let file: unknown;
  try { file = JSON.parse(source); } catch { throw new Error(INVALID); }
  requireValid(isRecord(file) && file.format === FORMAT && file.version === 1);
  requireValid(file.id === expectedId && TOKEN.test(expectedId));
  return file;
}

export function parseProfile(source: string, expectedId: string): ProfileDocument {
  const file = readDocument(source, expectedId);
  const preferences = readChanges(file.preferences, PREFERENCES.length, readPreference);
  requireValid(preferences.length === PREFERENCES.length);
  return {
    format: FORMAT, version: 1, id: expectedId,
    library: readChanges(file.library, MAX_RECORDS, readSeries),
    ratings: readChanges(file.ratings, MAX_RECORDS, readRating),
    preferences,
    ...(file.friends === undefined ? {} : { friends: readChanges(file.friends, MAX_RECORDS, readFriend) }),
    ...(file.profiles === undefined ? {} : { profiles: readProfiles(file.profiles) })
  };
}

export function validateCounts({ library, ratings, friends = [], profiles }: ProfileDocument): void {
  const list = profiles?.list ?? [];
  const libraries = list.map(({ value }) => value?.library ?? []);
  requireValid([library, ratings, friends, list, ...libraries].every((rows) => rows.length <= MAX_RECORDS));
}

export function serializeProfile(document: ProfileDocument): string {
  const source = JSON.stringify(document);
  checkSize(source);
  return source;
}
