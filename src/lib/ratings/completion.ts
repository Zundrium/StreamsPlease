import { librarySection } from '$lib/library';
import { ratingSeries, type RatingSeries } from '$lib/ratings/model';
import type { EpisodePlaybackRequest, EpisodeSegment, LibraryEntry, SubsPleaseShowResponse } from '$lib/types';

export type SeriesDetails = Pick<SubsPleaseShowResponse, 'slug' | 'title' | 'metadata_id' | 'mal_id' | 'episode_count' | 'status'>;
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

export function playbackRatingSeries(
  episode: EpisodePlaybackRequest,
  watched: WatchedPlayback,
  entry: LibraryEntry | undefined,
  details: SeriesDetails | undefined
): RatingSeries | undefined {
  const { anilistId, slug } = episode;
  if (entry && (anilistId && entry.anilistId ? anilistId !== entry.anilistId : slug !== entry.slug)) return;
  if (details && (anilistId && details.metadata_id ? anilistId !== details.metadata_id : slug !== details.slug)) return;
  if (entry?.anilistId && details?.metadata_id && entry.anilistId !== details.metadata_id) return;
  if (entry?.malId && details?.mal_id && entry.malId !== details.mal_id) return;
  const status = details?.status ?? entry?.status;
  if (!canFinish(status)) return;
  const count = details?.episode_count ?? entry?.episodeCount;
  const id = anilistId ?? details?.metadata_id ?? entry?.anilistId;
  const malId = details?.mal_id ?? entry?.malId;
  const complete = completedRatingSeries(watched.completed);
  if (complete && (!count || (complete.watched ?? 0) >= count)) {
    return { ...complete, anilistId: id ?? complete.anilistId, malId: malId ?? complete.malId };
  }
  if (!count || !/^\d+$/.test(episode.episode) || Number(episode.episode) !== count) return;
  const watchedCount = entry ? Math.min(entry.watchedEpisodes.length, count) : 1;
  if (!watched.shared && entry?.following && watchedCount < count) return;
  return {
    anilistId: id, malId, slug, title: details?.title || entry?.title || episode.title,
    episodes: count, watched: watchedCount, listStatus: watchedCount === count ? 'Completed' : 'Watching'
  };
}

export function atPlaybackEnd(time: number, duration: number, ending?: EpisodeSegment, paused = false): boolean {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return false;
  if (ending?.kind !== 'ending') return time >= duration - Math.min(1, duration * 0.02);
  return time >= ending.end || (paused && duration - time <= 0.1);
}
