import { cleanRating, MAX_RATINGS, RatingIndex, ratingSeries, validRatingId, type PersonalRating } from '$lib/ratings/model';
import type { LibraryEntry } from '$lib/library/types';
import type { MalRating, RatingMapping } from '$lib/ratings/types';

function uniqueMatches(mappings: RatingMapping[]): Map<number, number | undefined> {
  const byMal = new Map<number, number | undefined>();
  for (const { malId, anilistId } of mappings) {
    const conflict = byMal.has(malId) && byMal.get(malId) !== anilistId;
    byMal.set(malId, conflict ? undefined : anilistId);
  }
  return byMal;
}

class RatingImport {
  private readonly index: RatingIndex;
  private readonly changed = new Set<PersonalRating>();
  private readonly incoming: PersonalRating[] = [];
  private readonly seen = new Set<number>();
  private kept = 0;
  private skipped = 0;

  constructor(current: PersonalRating[]) {
    this.index = new RatingIndex(current);
  }

  private preserveLocal(rating: PersonalRating, existing: PersonalRating, replace: boolean) {
    if (!replace || existing.score === rating.score) this.kept++;
    this.changed.add(existing);
    if (!replace) rating.score = existing.score;
    rating.anilistId ??= existing.anilistId;
    rating.slug = existing.slug;
    rating.title = existing.title;
    rating.episodes = existing.episodes ?? rating.episodes;
    rating.watched = existing.watched ?? rating.watched;
    rating.listStatus = existing.listStatus ?? rating.listStatus;
  }

  add(row: MalRating, anilistId: number | undefined, replace: boolean) {
    const rating = cleanRating({ ...row, anilistId });
    if (!rating || !rating.malId || this.seen.has(rating.malId) || this.index.conflicts(rating)) {
      this.skipped++;
      return;
    }
    this.seen.add(rating.malId);
    const existing = this.index.find(rating);
    if (existing) this.preserveLocal(rating, existing, replace);
    this.index.add(rating);
    this.incoming.push(rating);
  }

  result(current: PersonalRating[]) {
    const { incoming, changed, kept, skipped } = this;
    const ratings = [...incoming, ...current.filter((item) => !changed.has(item))];
    if (ratings.length > MAX_RATINGS) throw new Error('Importing these scores would exceed the 10,000 rating limit.');
    const unlinked = incoming.filter((item) => !item.anilistId).length;
    return { ratings, added: incoming.length - changed.size, updated: changed.size - kept, kept, skipped, unlinked };
  }
}

export function mergeRatings(
  current: PersonalRating[], imported: MalRating[], mappings: RatingMapping[], replace: boolean
) {
  const byMal = uniqueMatches(mappings);
  const batch = new RatingImport(current);
  for (const row of imported) batch.add(row, byMal.get(row.malId), replace);
  return batch.result(current);
}

function libraryMatches(entries: LibraryEntry[]) {
  const byAniList = new Map(entries.filter((entry) => entry.anilistId).map((entry) => [entry.anilistId, entry]));
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
  const byMal = new Map(entries.filter((entry) => entry.malId).map((entry) => [entry.malId, entry]));
  return (rating: PersonalRating) => {
    if (rating.anilistId) return byAniList.get(rating.anilistId);
    if (rating.malId) return byMal.get(rating.malId);
    if (rating.slug) return bySlug.get(rating.slug);
  };
}

function exportRow(rating: PersonalRating, malId: number, entry?: LibraryEntry): MalRating {
  const progress = entry?.following ? ratingSeries(entry) : rating;
  return {
    malId, title: rating.title, score: rating.score, episodes: progress.episodes ?? rating.episodes ?? 0,
    watched: progress.watched ?? 0, listStatus: progress.listStatus ?? 'Plan to Watch'
  };
}

export function exportRatings(
  ratings: PersonalRating[], entries: LibraryEntry[], mappings: RatingMapping[]
): MalRating[] {
  const byId = new Map(mappings.map(({ malId, anilistId }) => [anilistId, malId]));
  const match = libraryMatches(entries);
  const rows = new Map<number, MalRating>();
  for (const rating of ratings) {
    const entry = match(rating);
    const id = rating.anilistId ?? entry?.anilistId;
    const malId = rating.malId ?? entry?.malId ?? (id && byId.get(id));
    if (!validRatingId(malId) || rows.has(malId) || (entry?.malId && entry.malId !== malId)) continue;
    rows.set(malId, exportRow(rating, malId, entry));
  }
  return [...rows.values()];
}
