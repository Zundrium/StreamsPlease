import { isRecord } from '$lib/catalog/guards';
import { librarySection } from '$lib/library';
import type { CatalogMedia, LibraryEntry, ListStatus, MalRating, RatingMapping } from '$lib/types';

export const MAX_RATINGS = 10_000;
export type RatingIdentity = { anilistId?: number; malId?: number; slug?: string };
export type RatingSeries = RatingIdentity & {
  title: string;
  episodes?: number;
  watched?: number;
  listStatus?: ListStatus;
};
export type PersonalRating = RatingSeries & { score: number };
export type RatingsProfile = { prompt: boolean; ratings: PersonalRating[] };

export function validRatingId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
}

export function validScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10;
}

function episodeCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99_999
    ? value : undefined;
}

export function listStatus(value: unknown): ListStatus | undefined {
  switch (value) {
    case 'Watching': case '1': return 'Watching';
    case 'Completed': case '2': return 'Completed';
    case 'On-Hold': case 'On Hold': case '3': return 'On-Hold';
    case 'Dropped': case '4': return 'Dropped';
    case 'Plan to Watch': case 'Plan to watch': case '6': return 'Plan to Watch';
  }
}

export function cleanRating(value: unknown): PersonalRating | undefined {
  if (!isRecord(value) || !validScore(value.score) || typeof value.title !== 'string') return;
  const title = value.title.replace(/[\p{Cc}\uFFFE\uFFFF]/gu, ' ').trim().slice(0, 512).toWellFormed();
  const { anilistId, malId, slug } = value;
  if (!title || (anilistId !== undefined && !validRatingId(anilistId)) ||
    (malId !== undefined && !validRatingId(malId)) ||
    (slug !== undefined && (typeof slug !== 'string' || !/^[a-z0-9-]{1,160}$/.test(slug))) ||
    !(anilistId || malId || slug)) return;
  return {
    anilistId, malId, slug, title, score: value.score,
    episodes: episodeCount(value.episodes), watched: episodeCount(value.watched),
    listStatus: listStatus(value.listStatus)
  };
}

export class RatingIndex {
  private readonly byAniList = new Map<number, PersonalRating>();
  private readonly byMal = new Map<number, PersonalRating>();
  private readonly bySlug = new Map<string, PersonalRating>();

  constructor(ratings: readonly PersonalRating[] = []) {
    for (const rating of ratings) this.add(rating);
  }

  add(rating: PersonalRating): void {
    if (rating.anilistId) this.byAniList.set(rating.anilistId, rating);
    if (rating.malId) this.byMal.set(rating.malId, rating);
    if (rating.slug) this.bySlug.set(rating.slug, rating);
  }

  find({ anilistId, malId, slug }: RatingIdentity): PersonalRating | undefined {
    const match = (anilistId && this.byAniList.get(anilistId)) ||
      (malId && this.byMal.get(malId)) || (slug && this.bySlug.get(slug));
    if (!match || (anilistId && match.anilistId && anilistId !== match.anilistId) ||
      (malId && match.malId && malId !== match.malId)) return;
    return match;
  }

  conflicts({ anilistId, malId }: RatingIdentity): boolean {
    if (!anilistId || !malId) return false;
    const first = this.byAniList.get(anilistId);
    const second = this.byMal.get(malId);
    return Boolean((first && second && first !== second) ||
      (first?.malId && first.malId !== malId) || (second?.anilistId && second.anilistId !== anilistId));
  }
}

export function parseRatingsProfile(value: unknown): RatingsProfile {
  const ratings: PersonalRating[] = [];
  const index = new RatingIndex();
  if (isRecord(value) && Array.isArray(value.ratings)) {
    for (const item of value.ratings.slice(0, MAX_RATINGS)) {
      const rating = cleanRating(item);
      if (!rating || index.find(rating) || index.conflicts(rating)) continue;
      index.add(rating);
      ratings.push(rating);
    }
  }
  return { prompt: !isRecord(value) || value.prompt !== false, ratings };
}

export function ratingSeries(entry: LibraryEntry): RatingSeries {
  const complete = librarySection(entry) === 'completed';
  const watched = Math.min(entry.watchedEpisodes.length, entry.episodeCount ?? Infinity);
  return {
    anilistId: entry.anilistId, malId: entry.malId, slug: entry.slug, title: entry.title,
    episodes: entry.episodeCount ?? (complete ? watched : undefined),
    watched, listStatus: complete ? 'Completed' : watched ? 'Watching' : 'Plan to Watch'
  };
}

export function setRating(
  ratings: PersonalRating[], series: RatingSeries, score: number | undefined
): PersonalRating[] {
  const index = new RatingIndex(ratings);
  if (index.conflicts(series)) throw new Error('The saved series IDs disagree. Your scores have been kept.');
  const existing = index.find(series);
  const remaining = existing ? ratings.filter((item) => item !== existing) : ratings;
  if (score === undefined) return remaining;
  const next = cleanRating({
    ...series, score,
    anilistId: series.anilistId ?? existing?.anilistId,
    malId: series.malId ?? existing?.malId,
    slug: series.slug ?? existing?.slug,
    episodes: series.episodes ?? existing?.episodes,
    watched: series.watched ?? existing?.watched,
    listStatus: series.listStatus ?? existing?.listStatus
  });
  if (!next) throw new Error('Choose a series and a whole number from 1 to 10.');
  if (remaining.length >= MAX_RATINGS) throw new Error('Your profile already has 10,000 ratings.');
  return [next, ...remaining];
}

export function mergeRatings(
  current: PersonalRating[], imported: MalRating[], mappings: RatingMapping[], replace: boolean
) {
  const byMal = new Map<number, number | undefined>();
  for (const { malId, anilistId } of mappings) {
    const conflict = byMal.has(malId) && byMal.get(malId) !== anilistId;
    byMal.set(malId, conflict ? undefined : anilistId);
  }
  const index = new RatingIndex(current);
  const changed = new Set<PersonalRating>();
  const incoming: PersonalRating[] = [];
  const seen = new Set<number>();
  let kept = 0;
  let skipped = 0;
  for (const row of imported) {
    const rating = cleanRating({ ...row, anilistId: byMal.get(row.malId) });
    if (!rating || !rating.malId || seen.has(rating.malId) || index.conflicts(rating)) {
      skipped++;
      continue;
    }
    seen.add(rating.malId);
    const existing = index.find(rating);
    if (existing) {
      if (!replace || existing.score === rating.score) kept++;
      changed.add(existing);
      rating.score = replace ? rating.score : existing.score;
      rating.anilistId ??= existing.anilistId;
      rating.slug = existing.slug;
      rating.title = existing.title;
      rating.episodes = existing.episodes ?? rating.episodes;
      rating.watched = existing.watched ?? rating.watched;
      rating.listStatus = existing.listStatus ?? rating.listStatus;
    }
    index.add(rating);
    incoming.push(rating);
  }
  const ratings = [...incoming, ...current.filter((item) => !changed.has(item))];
  if (ratings.length > MAX_RATINGS) throw new Error('Importing these scores would exceed the 10,000 rating limit.');
  const unlinked = incoming.filter((item) => !item.anilistId).length;
  return { ratings, added: incoming.length - changed.size, updated: changed.size - kept, kept, skipped, unlinked };
}

export function exportRatings(
  ratings: PersonalRating[], entries: LibraryEntry[], mappings: RatingMapping[]
): MalRating[] {
  const byId = new Map(mappings.map(({ malId, anilistId }) => [anilistId, malId]));
  const byAniList = new Map(entries.filter((entry) => entry.anilistId).map((entry) => [entry.anilistId, entry]));
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
  const byMal = new Map(entries.filter((entry) => entry.malId).map((entry) => [entry.malId, entry]));
  const seen = new Set<number>();
  const rows: MalRating[] = [];
  for (const rating of ratings) {
    const entry = rating.anilistId ? byAniList.get(rating.anilistId)
      : rating.malId ? byMal.get(rating.malId) : rating.slug ? bySlug.get(rating.slug) : undefined;
    const id = rating.anilistId ?? entry?.anilistId;
    const malId = rating.malId ?? entry?.malId ?? (id && byId.get(id));
    if (!validRatingId(malId) || seen.has(malId) || (entry?.malId && entry.malId !== malId)) continue;
    const progress = entry?.following ? ratingSeries(entry) : rating;
    rows.push({
      malId, title: rating.title, score: rating.score, episodes: progress.episodes ?? rating.episodes ?? 0,
      watched: progress.watched ?? 0, listStatus: progress.listStatus ?? 'Plan to Watch'
    });
    seen.add(malId);
  }
  return rows;
}

export function afterSeriesRecommendations(
  id: number, items: CatalogMedia[], entries: readonly LibraryEntry[], ratings: RatingIndex
): CatalogMedia[] {
  const excluded = new Set([id]);
  for (const entry of entries) {
    if (entry.anilistId && (entry.following || entry.discoveryVerdict === 'pass' || entry.watchedEpisodes.length)) {
      excluded.add(entry.anilistId);
    }
  }
  const result: CatalogMedia[] = [];
  for (const item of items) {
    if (excluded.has(item.id) || ratings.find({ anilistId: item.id, malId: item.idMal })) continue;
    excluded.add(item.id);
    result.push(item);
    if (result.length === 4) break;
  }
  return result;
}
