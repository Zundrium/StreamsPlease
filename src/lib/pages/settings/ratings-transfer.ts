import { resolveRatingIds } from '$lib/ratings/myanimelist';
import type { BackendCall } from '$lib/backend/command-contract';
import type { RatingIdentity } from '$lib/ratings/model';
import type { RatingsStore } from '$lib/ratings/store.svelte';
import type { MalRating } from '$lib/ratings/types';
import type { LibraryEntry } from '$lib/library/types';

type ImportResult = ReturnType<RatingsStore['importScores']>;

export function importSummary(result: ImportResult, skipped: number): string {
  const totalSkipped = result.skipped + skipped;
  const counts = `${result.added} added, ${result.updated} replaced, ${result.kept} kept, ${totalSkipped} skipped.`;
  if (!result.unlinked) return counts;
  return counts + ` ${result.unlinked} saved with a MyAnimeList ID only. Import again later to retry matching.`;
}

export function exportSummary(count: number, total: number): string {
  const message = `Exported ${count} ${count === 1 ? 'rating' : 'ratings'}.`;
  if (count === total) return message;
  return message + ` Skipped ${total - count} without a unique MyAnimeList ID.`;
}

export async function importMappings(
  call: BackendCall, rows: MalRating[], local: RatingIdentity[], isCurrent: () => boolean
) {
  const known = local.flatMap(({ anilistId, malId }) => anilistId && malId ? [{ anilistId, malId }] : []);
  const mapped = new Set(known.map((item) => item.malId));
  const ids = rows.map((row) => row.malId).filter((id) => !mapped.has(id));
  const mappings = await resolveRatingIds(call, 'myanimelist', ids, isCurrent);
  return [...known, ...mappings];
}

export function exportMappings(
  call: BackendCall, snapshot: RatingIdentity[], entries: LibraryEntry[], isCurrent: () => boolean
) {
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry.anilistId]));
  const ids = snapshot.flatMap((item) => {
    const id = item.anilistId ?? (item.slug && bySlug.get(item.slug));
    return !item.malId && id ? [id] : [];
  });
  return resolveRatingIds(call, 'anilist', ids, isCurrent);
}
