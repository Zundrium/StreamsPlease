import { playbackRequest } from '$lib/player/episodes/playback-request';
import { preferredDownload } from '$lib/catalog/media';
import { libraryEntryMatches } from '$lib/library/identity';
import { nextUnwatchedEpisode } from '$lib/library/selectors';
import { sortEpisodeNumbers } from '$lib/library/episode-order';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { LibraryEntry } from '$lib/library/types';
import type { PlaybackQuality } from '$lib/settings/types';
import type { ReleaseDownload, EpisodeRelease, ShowDetails } from '$lib/catalog/types';

export type NextEpisodePlan = {
  episode: EpisodePlaybackRequest | null;
  fromLibrary: boolean;
};

export type NextEpisodeDeps = {
  timezone: string;
  preferredQuality: PlaybackQuality;
  libraryEntries: () => readonly LibraryEntry[];
  loadShow: (slug: string, timezone: string, anilistId?: number) => Promise<ShowDetails>;
  onSeries?: (details: ShowDetails) => void;
  isCurrent: () => boolean;
};

export function episodePlaybackKey(request: Pick<EpisodePlaybackRequest, 'slug' | 'episode'>): string {
  return `${request.slug}:${request.episode}`;
}

export function sameEpisode(left: string, right: string): boolean {
  if (left === right) return true;
  const leftNumber = Number.parseFloat(left);
  const rightNumber = Number.parseFloat(right);
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber === rightNumber;
}

export function nextRelease(
  details: ShowDetails,
  currentEpisode: string
): EpisodeRelease | undefined {
  const releases = Object.values(details.episode ?? {});
  const episodeOrder = sortEpisodeNumbers(releases.map((release) => release.episode));
  const currentIndex = episodeOrder.findIndex((episode) => sameEpisode(episode, currentEpisode));
  if (currentIndex < 0) return undefined;
  const nextEpisodeNumber = episodeOrder[currentIndex + 1];
  return nextEpisodeNumber
    ? releases.find((release) => release.episode === nextEpisodeNumber)
    : undefined;
}

export function continuationDownload(
  release: EpisodeRelease,
  currentQuality: string,
  preferredQuality: PlaybackQuality
): ReleaseDownload | undefined {
  return (
    release.downloads.find((download) => download.res === currentQuality) ??
    preferredDownload(release, preferredQuality)
  );
}

export function libraryRecommendationCandidates(
  entries: readonly LibraryEntry[],
  request: EpisodePlaybackRequest
): LibraryEntry[] {
  const candidates = entries.filter(
    (entry) =>
      entry.following &&
      !libraryEntryMatches(entry, request.anilistId, request.slug) &&
      Boolean(nextUnwatchedEpisode(entry))
  );
  return [
    ...candidates.filter((entry) => entry.watchedEpisodes.length > 0),
    ...candidates.filter((entry) => entry.watchedEpisodes.length === 0)
  ];
}

function continuation(
  details: ShowDetails, release: EpisodeRelease | undefined, request: EpisodePlaybackRequest,
  deps: NextEpisodeDeps, entry?: LibraryEntry
) {
  if (!release) return null;
  const download = continuationDownload(release, request.quality, deps.preferredQuality);
  if (!download?.magnet) return null;
  return playbackRequest(details, entry ?? request, release, download, entry ? undefined : request.magnet);
}

async function libraryEpisode(entry: LibraryEntry, request: EpisodePlaybackRequest, deps: NextEpisodeDeps) {
  const episode = nextUnwatchedEpisode(entry);
  if (!episode) return null;
  const details = await deps.loadShow(entry.slug, deps.timezone, entry.anilistId);
  if (!deps.isCurrent()) return null;
  const release = Object.values(details.episode ?? {}).find(item => sameEpisode(item.episode, episode));
  return continuation(details, release, request, deps, entry);
}

async function libraryRecommendation(request: EpisodePlaybackRequest, deps: NextEpisodeDeps) {
  for (const entry of libraryRecommendationCandidates(deps.libraryEntries(), request)) {
    const next = await libraryEpisode(entry, request, deps).catch(() => null);
    if (!deps.isCurrent()) return;
    if (next) return next;
  }
  return null;
}

export async function planNextEpisode(
  request: EpisodePlaybackRequest, deps: NextEpisodeDeps
): Promise<NextEpisodePlan | undefined> {
  try {
    const details = await deps.loadShow(request.slug, deps.timezone, request.anilistId);
    if (!deps.isCurrent()) return;
    deps.onSeries?.(details);
    const next = continuation(details, nextRelease(details, request.episode), request, deps);
    if (next) return { episode: next, fromLibrary: false };
    const episode = await libraryRecommendation(request, deps);
    if (episode !== undefined && deps.isCurrent()) return { episode, fromLibrary: Boolean(episode) };
  } catch {
    return deps.isCurrent() ? { episode: null, fromLibrary: false } : undefined;
  }
}
