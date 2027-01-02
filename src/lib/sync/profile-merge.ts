import { RatingIndex, type PersonalRating } from '$lib/ratings/model';
import {
  ratingKey, requireValid, validateCounts, type Change, type ProfileDocument, type ProfileList, type ProfileRecord,
  type Series
} from './profile-format';

export function latestFirst<T>(a: Change<T>, b: Change<T>): number {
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

function promote<T extends { anilistId?: number }>(
  rows: Change<T | null>[],
  resolve: (value: T) => { key: string; value: T } | undefined,
  combine?: (latest: T | null, earlier: T | null) => T | null
): Change<T | null>[] {
  const promoted: Change<T | null>[] = [];
  const canonical = rows.map((row) => {
    if (!row.value || row.value.anilistId) return row;
    const match = resolve(row.value);
    if (!match) return row;
    promoted.push({ ...row, ...match });
    return { ...row, at: row.at + 1, value: null };
  });
  return promoted.length ? mergeChanges(promoted, canonical, combine) : rows;
}

function knownSeries(rows: ProfileDocument['library']): Map<string, Series> {
  const known = new Map<string, Series>();
  for (const { value } of rows) {
    if (!value?.anilistId) continue;
    requireValid(!known.has(value.slug));
    known.set(value.slug, value);
  }
  return known;
}

function resolveSeries(rows: ProfileDocument['library']): ProfileDocument['library'] {
  const known = knownSeries(rows);
  return promote(rows, (series) => {
    const match = known.get(series.slug);
    if (!match) return;
    requireValid(!match.malId || !series.malId || match.malId === series.malId);
    return {
      key: 'a' + match.anilistId,
      value: { ...series, anilistId: match.anilistId, malId: series.malId ?? match.malId }
    };
  }, combineSeries);
}

function knownRatings(rows: ProfileDocument['ratings']): RatingIndex {
  const index = new RatingIndex();
  for (const { value } of rows) {
    if (!value?.anilistId) continue;
    requireValid(!index.conflicts(value));
    index.add(value);
  }
  return index;
}

function resolveRatings(rows: ProfileDocument['ratings']): ProfileDocument['ratings'] {
  const index = knownRatings(rows);
  return promote(rows, (rating) => {
    const match = index.find(rating);
    if (!match) return;
    const value: PersonalRating = {
      ...rating, anilistId: match.anilistId, malId: rating.malId ?? match.malId, slug: rating.slug ?? match.slug
    };
    return { key: ratingKey(match), value };
  });
}

function mergePreferences(
  local: ProfileDocument['preferences'], remote: ProfileDocument['preferences']
): ProfileDocument['preferences'] {
  const rows = [...local, ...remote].filter(({ key }) => key === 'torrentProviders');
  const empty = rows.filter(({ value }) => Array.isArray(value) && !value.length);
  if (empty.length === rows.length) return mergeChanges(local, remote);
  const stated = (row: typeof rows[number]) => !empty.includes(row);
  return mergeChanges(local.filter(stated), remote.filter(stated));
}

function combineRecords(latest: ProfileRecord | null, earlier: ProfileRecord | null): ProfileRecord | null {
  if (!latest || !earlier) return null;
  return { ...latest, library: mergeChanges(latest.library, earlier.library, combineSeries) };
}

function resolveRecord(row: Change<ProfileRecord | null>): Change<ProfileRecord | null> {
  if (!row.value) return row;
  return { ...row, value: { ...row.value, library: resolveSeries(mergeChanges(row.value.library, [])) } };
}

function mergeProfileLists(local?: ProfileList, remote?: ProfileList): Pick<ProfileDocument, 'profiles'> {
  if (!local && !remote) return {};
  const enabled = mergeChanges(local?.enabled ?? [], remote?.enabled ?? []);
  const list = mergeChanges(local?.list ?? [], remote?.list ?? [], combineRecords).map(resolveRecord);
  return { profiles: { enabled, list } };
}

export function mergeProfiles(local: ProfileDocument, remote: ProfileDocument): ProfileDocument {
  requireValid(local.id === remote.id);
  const library = resolveSeries(mergeChanges(local.library, remote.library, combineSeries));
  const ratings = resolveRatings(mergeChanges(local.ratings, remote.ratings));
  const friends = local.friends || remote.friends ? mergeChanges(local.friends ?? [], remote.friends ?? []) : undefined;
  const document = {
    ...remote, library, ratings, preferences: mergePreferences(local.preferences, remote.preferences),
    ...(friends ? { friends } : {}),
    ...mergeProfileLists(local.profiles, remote.profiles)
  };
  validateCounts(document);
  return document;
}
