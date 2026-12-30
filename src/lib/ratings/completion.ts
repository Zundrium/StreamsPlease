import { librarySection } from '$lib/library/selectors';
import { ratingSeries, type RatingSeries } from '$lib/ratings/model';
import type { EpisodePlaybackRequest, EpisodeSegment } from '$lib/player/types';
import type { LibraryEntry } from '$lib/library/types';
import type { ShowDetails } from '$lib/catalog/types';

export type SeriesDetails = Pick<ShowDetails, 'slug' | 'title' | 'metadata_id' | 'mal_id' | 'episode_count' | 'status'>;
export type WatchedPlayback = {
  completed?: LibraryEntry;
  shared: boolean;
};

function canFinish(status?: string): boolean {
  return !status || status === 'FINISHED' || status === 'RELEASING';
}

export function completedRatingSeries(entry: LibraryEntry | undefined): RatingSeries | undefined {
  if (!entry || !canFinish(entry.status) || librarySection(entry) !== 'completed') return;
  if (entry.episodeCount && entry.watchedEpisodes.length < entry.episodeCount) return;
  return ratingSeries(entry);
}

function matchesDetails(episode: EpisodePlaybackRequest, entry?: LibraryEntry, details?: SeriesDetails): boolean {
  const { anilistId, slug } = episode;
  if (entry && (anilistId && entry.anilistId ? anilistId !== entry.anilistId : slug !== entry.slug)) return false;
  if (details && (anilistId && details.metadata_id ? anilistId !== details.metadata_id : slug !== details.slug)) return false;
  if (entry?.anilistId && details?.metadata_id && entry.anilistId !== details.metadata_id) return false;
  if (entry?.malId && details?.mal_id && entry.malId !== details.mal_id) return false;
  return true;
}

function finaleRating(episode: EpisodePlaybackRequest, shared: boolean, series: RatingSeries, entry?: LibraryEntry) {
  const count = series.episodes;
  if (!count || !/^\d+$/.test(episode.episode) || Number(episode.episode) !== count) return;
  const watched = entry ? Math.min(entry.watchedEpisodes.length, count) : 1;
  if (!shared && entry?.following && watched < count) return;
  const listStatus = watched === count ? 'Completed' : 'Watching';
  return { ...series, watched, listStatus } satisfies RatingSeries;
}

function playbackSeries(episode: EpisodePlaybackRequest, entry?: LibraryEntry, details?: SeriesDetails): RatingSeries {
  return {
    anilistId: episode.anilistId ?? details?.metadata_id ?? entry?.anilistId,
    malId: details?.mal_id ?? entry?.malId,
    slug: episode.slug,
    title: details?.title || entry?.title || episode.title,
    episodes: details?.episode_count ?? entry?.episodeCount
  };
}

export function playbackRatingSeries(
  episode: EpisodePlaybackRequest,
  watched: WatchedPlayback,
  entry: LibraryEntry | undefined,
  details: SeriesDetails | undefined
): RatingSeries | undefined {
  if (!matchesDetails(episode, entry, details) || !canFinish(details?.status ?? entry?.status)) return;
  const series = playbackSeries(episode, entry, details);
  const complete = completedRatingSeries(watched.completed);
  if (complete && (!series.episodes || (complete.watched ?? 0) >= series.episodes)) {
    return { ...complete, anilistId: series.anilistId ?? complete.anilistId, malId: series.malId ?? complete.malId };
  }
  return finaleRating(episode, watched.shared, series, entry);
}

export function atPlaybackEnd(time: number, duration: number, ending?: EpisodeSegment, paused = false): boolean {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return false;
  if (ending?.kind !== 'ending') return time >= duration - Math.min(1, duration * 0.02);
  return time >= ending.end || (paused && duration - time <= 0.1);
}
