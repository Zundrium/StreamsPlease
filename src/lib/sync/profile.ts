import { isRecord } from '$lib/catalog/guards';
import { isLibraryBackupEntry, normalizeLibraryEntry, sortEpisodeNumbers } from '$lib/library';
import { cleanRating, MAX_RATINGS, RatingIndex, type PersonalRating } from '$lib/ratings/model';
import { normalizeSettings, type AppSettings } from '$lib/settings';
import type { LibraryEntry } from '$lib/types';

const FORMAT = 'streamsplease-profile';
const INVALID = 'This profile file is incomplete or invalid. Your data has been kept.';
const TOKEN = /^[0-9a-f]{32}$/;
const SERIES = /^(?:a[1-9]\d{0,15}|s[a-z0-9-]{1,160})$/;
const MAX_RECORDS = 20_000;
const LIMIT = 8_000_000;
const PREFERENCES = [
  'preferredQuality', 'preferredSubtitleLanguage', 'torrentProviders', 'catalogProviderOrder', 'roomDisplayName', 'prompt'
] as const;
type Preference = typeof PREFERENCES[number];
type Preferences = Pick<AppSettings, Exclude<Preference, 'prompt'>> & { prompt: boolean };
export type ProfileData = {
  library: LibraryEntry[];
  ratings: PersonalRating[];
  preferences: Preferences;
};

type Change<T> = { key: string; at: number; by: string; value: T };
type Series = Omit<LibraryEntry, 'watchedEpisodes'> & { episodes: Change<boolean>[] };
export type ProfileDocument = {
  format: typeof FORMAT;
  version: 1;
  id: string;
  library: Change<Series | null>[];
  ratings: Change<PersonalRating | null>[];
  preferences: Change<Preferences[Preference]>[];
};

export function profileToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function profilePreferences(settings: AppSettings, prompt: boolean): Preferences {
  const { preferredQuality, preferredSubtitleLanguage, torrentProviders, catalogProviderOrder, roomDisplayName } = settings;
  return { preferredQuality, preferredSubtitleLanguage, torrentProviders, catalogProviderOrder, roomDisplayName, prompt };
}

function seriesKey(entry: LibraryEntry): string {
  return entry.anilistId ? 'a' + entry.anilistId : 's' + entry.slug;
}

function ratingKey(rating: PersonalRating): string {
  return rating.anilistId ? 'a' + rating.anilistId : rating.malId ? 'm' + rating.malId : 's' + rating.slug;
}

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error(INVALID);
}

function safeImage(source: string | undefined): string | undefined {
  if (!source || source.length > 2048) return;
  if (/^https:\/\/(?:subsplease\.org|(?:s4|s)\.anilist\.co|cdn\.myanimelist\.net|media\.kitsu\.app|img1\.ak\.crunchyroll\.com|i\.ytimg\.com|img\.youtube\.com)\//i.test(source)) return source;
}

function sanitize(entry: LibraryEntry): LibraryEntry {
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

function checkSize(source: string) {
  if (new TextEncoder().encode(source).byteLength > LIMIT) throw new Error('The profile is larger than 8 MB.');
}

export function parseProfile(source: string, expectedId: string): ProfileDocument {
  checkSize(source);
  let file: unknown;
  try { file = JSON.parse(source); } catch { throw new Error(INVALID); }
  requireValid(isRecord(file) && file.format === FORMAT && file.version === 1);
  requireValid(file.id === expectedId && TOKEN.test(expectedId));
  const preferences = readChanges(file.preferences, PREFERENCES.length, readPreference);
  requireValid(preferences.length === PREFERENCES.length);
  return {
    format: FORMAT, version: 1, id: expectedId,
    library: readChanges(file.library, MAX_RECORDS, readSeries),
    ratings: readChanges(file.ratings, MAX_RECORDS, readRating),
    preferences
  };
}

export function serializeProfile(document: ProfileDocument): string {
  const source = JSON.stringify(document);
  checkSize(source);
  return source;
}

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

export function captureProfile(
  previous: ProfileDocument | undefined, data: ProfileData, id: string, by: string, now: number
): ProfileDocument {
  const before = new Map(previous?.library.map(({ key, value }) => [key, value]));
  const library = new Map<string, Series | null>();
  for (const entry of data.library) {
    const key = seriesKey(entry);
    const old = before.get(key);
    const episodes = record(old?.episodes ?? [], new Map(entry.watchedEpisodes.map((ep) => [ep, true])), by, now, false);
    if (old && old.updatedAt === entry.updatedAt && old.following === entry.following &&
      old.discoveryVerdict === entry.discoveryVerdict && old.libraryDismissed === entry.libraryDismissed &&
      JSON.stringify(old.resumePoint) === JSON.stringify(entry.resumePoint) &&
      episodes.every((item, i) => old.episodes[i] === item)) {
      library.set(key, old);
      continue;
    }
    const { watchedEpisodes, ...series } = sanitize(entry);
    library.set(key, { ...series, episodes });
  }
  const ratings = new Map(data.ratings.map((rating) => [ratingKey(rating), cleanRating(rating) ?? null]));
  const preferences = new Map(PREFERENCES.map((key) => [key, data.preferences[key]]));
  const document: ProfileDocument = {
    format: FORMAT, version: 1, id,
    library: record(previous?.library ?? [], library, by, now, null, (a, b) => a === b),
    ratings: record(previous?.ratings ?? [], ratings, by, now, null),
    preferences: record(previous?.preferences ?? [], preferences, by, now, undefined)
  };
  requireValid(document.library.length <= MAX_RECORDS && document.ratings.length <= MAX_RECORDS);
  if (!previous) {
    for (const item of document.library) {
      if (!item.value) continue;
      item.at = Math.max(0, Date.parse(item.value.updatedAt) || 0);
      for (const ep of item.value.episodes) ep.at = item.at;
    }
    return mergeProfiles(document, document);
  }
  return document;
}

function latestFirst<T>(a: Change<T>, b: Change<T>): number {
  return b.at - a.at || (a.by === b.by ? 0 : a.by > b.by ? -1 : 1);
}

function mergeChanges<T>(
  local: Change<T>[], remote: Change<T>[], combine?: (latest: T, earlier: T) => T
): Change<T>[] {
  const merged = new Map(remote.map((row) => [row.key, row]));
  for (const row of local) {
    const other = merged.get(row.key);
    if (!other) {
      merged.set(row.key, row);
      continue;
    }
    const [latest, earlier] = latestFirst(row, other) < 0 ? [row, other] : [other, row];
    merged.set(row.key, combine ? { ...latest, value: combine(latest.value, earlier.value) } : latest);
  }
  return [...merged.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

function combineSeries(latest: Series | null, earlier: Series | null): Series | null {
  if (!latest || !earlier) return latest;
  const episodes = mergeChanges(latest.episodes, earlier.episodes);
  const resumePoint = episodes.some((ep) => ep.value && ep.key === latest.resumePoint?.episode)
    ? undefined : latest.resumePoint;
  return { ...latest, episodes, resumePoint };
}

function resolveSeries(rows: ProfileDocument['library']): ProfileDocument['library'] {
  const known = new Map<string, Series>();
  for (const { value } of rows) {
    if (!value?.anilistId) continue;
    requireValid(!known.has(value.slug));
    known.set(value.slug, value);
  }
  const promoted: ProfileDocument['library'] = [];
  const canonical = rows.map((row) => {
    const value = row.value;
    if (!value || value.anilistId) return row;
    const match = known.get(value.slug);
    if (!match) return row;
    requireValid(!match.malId || !value.malId || match.malId === value.malId);
    promoted.push({
      ...row, key: 'a' + match.anilistId,
      value: { ...value, anilistId: match.anilistId, malId: value.malId ?? match.malId }
    });
    return { ...row, at: row.at + 1, value: null };
  });
  return promoted.length ? mergeChanges(promoted, canonical, combineSeries) : rows;
}

function resolveRatings(rows: ProfileDocument['ratings']): ProfileDocument['ratings'] {
  const index = new RatingIndex();
  for (const { value } of rows) {
    if (!value?.anilistId) continue;
    requireValid(!index.conflicts(value));
    index.add(value);
  }
  const promoted: ProfileDocument['ratings'] = [];
  const canonical = rows.map((row) => {
    const rating = row.value;
    if (!rating || rating.anilistId) return row;
    const match = index.find(rating);
    if (!match) return row;
    promoted.push({
      ...row, key: ratingKey(match),
      value: {
        ...rating, anilistId: match.anilistId, malId: rating.malId ?? match.malId,
        slug: rating.slug ?? match.slug
      }
    });
    return { ...row, at: row.at + 1, value: null };
  });
  return promoted.length ? mergeChanges(promoted, canonical) : rows;
}

export function mergeProfiles(local: ProfileDocument, remote: ProfileDocument): ProfileDocument {
  requireValid(local.id === remote.id);
  const library = resolveSeries(mergeChanges(local.library, remote.library, combineSeries));
  const ratings = resolveRatings(mergeChanges(local.ratings, remote.ratings));
  requireValid(library.length <= MAX_RECORDS && ratings.length <= MAX_RECORDS);
  return { ...remote, library, ratings, preferences: mergeChanges(local.preferences, remote.preferences) };
}

export function materializeProfile(document: ProfileDocument, existing: LibraryEntry[]): ProfileData {
  const local = new Map(existing.map((entry) => [seriesKey(entry), entry]));
  const library: LibraryEntry[] = [];
  const slugs = new Set<string>();
  for (const { key, value } of document.library) {
    if (!value) continue;
    const { episodes, ...series } = value;
    const watchedEpisodes = sortEpisodeNumbers(episodes.filter((ep) => ep.value).map((ep) => ep.key));
    const current = local.get(key);
    const entry = current?.updatedAt === series.updatedAt ? {
      ...current,
      following: series.following,
      discoveryVerdict: series.discoveryVerdict,
      libraryDismissed: series.libraryDismissed,
      resumePoint: series.resumePoint
    } : series;
    requireValid(!slugs.has(entry.slug));
    slugs.add(entry.slug);
    const resumePoint = entry.resumePoint && !watchedEpisodes.includes(entry.resumePoint.episode) ? entry.resumePoint : undefined;
    library.push({ ...entry, watchedEpisodes, resumePoint });
  }
  const ratings: PersonalRating[] = [];
  const index = new RatingIndex();
  for (const { value } of [...document.ratings].sort(latestFirst)) {
    if (!value) continue;
    requireValid(!index.conflicts(value));
    if (index.find(value)) continue;
    ratings.push(value);
    index.add(value);
  }
  requireValid(library.length <= 10_000 && ratings.length <= MAX_RATINGS);
  const prefs = Object.fromEntries(document.preferences.map(({ key, value }) => [key, value]));
  const preferences = profilePreferences(normalizeSettings(prefs), prefs.prompt !== false);
  return { library, ratings, preferences };
}
