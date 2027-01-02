import type { EpisodeResumePoint, LibraryEntry } from '$lib/library/types';
import { episodeNumberKey } from '$lib/catalog/episode-metadata';
import { matchLibrarySeries, type LibraryIdentity, replaceAt } from '$lib/library/identity';

export const WATCHED_PROGRESS_RATIO = 0.8;
export const RESUME_MIN_SECONDS = 10;

type SavedEpisodes = Pick<LibraryEntry, 'availableEpisodes' | 'watchedEpisodes'>;

function matchingLabel(labels: readonly string[], episode: string): string | undefined {
  if (labels.includes(episode)) return episode;
  const key = episodeNumberKey(episode);
  return labels.find(label => episodeNumberKey(label) === key);
}

export function hasEpisode(labels: readonly string[], episode: string): boolean {
  return matchingLabel(labels, episode) !== undefined;
}

export function savedEpisode(entry: SavedEpisodes, episode: string): string {
  return matchingLabel(entry.availableEpisodes, episode) ?? matchingLabel(entry.watchedEpisodes, episode) ?? episode;
}

export function activeResumePoint(
  point: EpisodeResumePoint | undefined,
  watchedEpisodes: readonly string[]
): EpisodeResumePoint | undefined {
  return point && !hasEpisode(watchedEpisodes, point.episode) ? point : undefined;
}

export function resumePosition(entry: LibraryEntry | undefined, episode: string): number {
  const point = entry ? activeResumePoint(entry.resumePoint, entry.watchedEpisodes) : undefined;
  return point && hasEpisode([point.episode], episode) ? point.position : 0;
}

export function lastUnfinishedEntry(entries: readonly LibraryEntry[]): LibraryEntry | undefined {
  let latest: LibraryEntry | undefined;
  for (const entry of entries) {
    const point = activeResumePoint(entry.resumePoint, entry.watchedEpisodes);
    if (point && (!latest?.resumePoint || point.updatedAt > latest.resumePoint.updatedAt)) latest = entry;
  }
  return latest;
}

function newResumePoint(
  entry: LibraryEntry, episode: string, position: number, duration: number, updatedAt: string
): EpisodeResumePoint | undefined {
  if (hasEpisode(entry.watchedEpisodes, episode)) return;
  const knownDuration = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : undefined;
  if (knownDuration && position / knownDuration >= WATCHED_PROGRESS_RATIO) return;
  const seconds = Math.floor(position);
  const previous = entry.resumePoint;
  if (previous?.episode === episode && previous.position === seconds && previous.duration === knownDuration) return;
  return knownDuration
    ? { episode, position: seconds, duration: knownDuration, updatedAt }
    : { episode, position: seconds, updatedAt };
}

export function setResumePoint(
  entries: LibraryEntry[], identity: LibraryIdentity, episode: string, position: number, duration: number,
  now = new Date().toISOString()
): LibraryEntry[] {
  const { index } = matchLibrarySeries(entries, identity.anilistId, identity.slug);
  if (index < 0 || !Number.isFinite(position) || position < RESUME_MIN_SECONDS) return entries;
  const entry = entries[index];
  const point = newResumePoint(entry, savedEpisode(entry, episode), position, duration, now);
  return point ? replaceAt(entries, index, { ...entry, resumePoint: point, updatedAt: now }) : entries;
}
