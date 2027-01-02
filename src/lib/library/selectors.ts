import { airingBadge } from '$lib/catalog/airing';
import type { LibraryEntry } from '$lib/library/types';
import { MAX_EPISODES_PER_ENTRY } from '$lib/library/limits';
import { sortEpisodeNumbers } from '$lib/library/episode-order';
import { activeResumePoint } from '$lib/library/resume';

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

function missesEpisodes({ status, episodeCount, watchedEpisodes }: LibraryEntry): boolean {
  return status === 'FINISHED' && !!episodeCount && watchedEpisodes.length < episodeCount;
}

export function librarySection(entry: LibraryEntry): LibrarySection | undefined {
  if (!entry.following) {
    return entry.discoveryVerdict === 'love' || entry.discoveryVerdict === 'maybe'
      ? 'backlog'
      : undefined;
  }
  if (!entry.watchedEpisodes.length) return activeResumePoint(entry.resumePoint, []) ? 'watching' : 'backlog';
  if (!isSeriesComplete(entry) || missesEpisodes(entry)) return 'watching';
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
