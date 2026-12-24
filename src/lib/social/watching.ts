import { isRecord } from '$lib/catalog/guards';
import { playbackSource, preferredDownload } from '$lib/catalog/media';
import { sortEpisodeNumbers, WATCHED_PROGRESS_RATIO } from '$lib/library';
import { sameEpisode } from '$lib/player/next-episode';
import { MAX_PARTICIPANTS, MAX_POSITION_SECONDS, roomMediaFrom } from '$lib/room/protocol';
import { isDeviceId } from '$lib/social/codes';
import type { EpisodePlaybackRequest, PlaybackQuality, Series, SubsPleaseShowResponse } from '$lib/types';

export type { Series };

export type WatchMark = {
  slug: string;
  anilistId?: number;
  members: string[];
  episode: string;
  position: number;
  completed: boolean;
};

const MAX_SYNCED = 2_000;

export function sameSeries(left: Pick<Series, 'slug' | 'anilistId'>, right: Pick<Series, 'slug' | 'anilistId'>): boolean {
  if (left.anilistId && right.anilistId) return left.anilistId === right.anilistId;
  return Boolean(left.slug && left.slug === right.slug);
}

function sameGroup(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((member) => right.includes(member));
}

function parseMark(value: unknown): WatchMark | null {
  if (!isRecord(value)) return null;
  const { anilistId, slug, members, episode, position, completed } = value;
  if (anilistId !== undefined && (typeof anilistId !== 'number' || !Number.isSafeInteger(anilistId) || anilistId < 1)) return null;
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,160}$/.test(slug)
    || !Array.isArray(members) || !members.length || members.length >= MAX_PARTICIPANTS
    || !members.every(isDeviceId) || new Set(members).size !== members.length
    || typeof episode !== 'string' || episode.length > 16 || /\p{Cc}/u.test(episode)
    || typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > MAX_POSITION_SECONDS
    || typeof completed !== 'boolean') return null;
  return { slug, ...(anilistId ? { anilistId } : {}), members: [...members].sort(), episode, position, completed };
}

export function parseMarks(value: unknown, friends: readonly string[]): WatchMark[] {
  if (!Array.isArray(value) || value.length > MAX_SYNCED) return [];
  const allowed = new Set(friends);
  const marks: WatchMark[] = [];
  for (const raw of value) {
    const mark = parseMark(raw);
    const members = mark?.members.filter((id) => allowed.has(id));
    if (!mark || !members?.length) continue;
    const index = marks.findIndex((other) => sameSeries(other, mark));
    if (index < 0) marks.push({ ...mark, members });
    else {
      const merged = [...new Set([...marks[index].members, ...members])].slice(0, MAX_PARTICIPANTS - 1).sort();
      marks[index] = { ...marks[index], members: merged };
    }
  }
  return marks;
}

export function markSeries(
  marks: WatchMark[],
  series: Series,
  members: readonly string[],
  progress?: { episode: string; position: number; duration: number }
): WatchMark[] {
  const previous = marks.find((item) => sameSeries(item, series));
  const episode = progress?.episode ?? previous?.episode ?? '';
  const position = progress ? Math.floor(progress.position) : previous?.position ?? 0;
  const completed = progress
    ? progress.duration > 0 && position >= progress.duration * WATCHED_PROGRESS_RATIO
    : previous?.completed ?? false;
  const mark = parseMark({
    slug: series.slug, anilistId: series.anilistId ?? previous?.anilistId, members, episode,
    position: completed ? 0 : position, completed
  });
  if (!mark || (previous && sameGroup(previous.members, mark.members) && previous.episode === mark.episode && previous.position === mark.position
    && previous.completed === mark.completed && previous.anilistId === mark.anilistId && previous.slug === mark.slug)) return marks;
  return [mark, ...marks.filter((item) => item !== previous)].slice(0, MAX_SYNCED);
}

export function suggestedEpisode(episodes: string[], mark?: WatchMark, unwatched = ''): string {
  const index = mark?.episode ? episodes.findIndex((value) => sameEpisode(value, mark.episode)) : -1;
  if (index < 0) return episodes.find((value) => sameEpisode(value, unwatched)) ?? episodes[0] ?? '';
  return (mark?.completed ? episodes[index + 1] : undefined) ?? episodes[index];
}

export function sharedPosition(mark: WatchMark | undefined, episode: string): number {
  return mark && !mark.completed && sameEpisode(mark.episode, episode) ? mark.position : 0;
}

export function playableEpisodes(details: SubsPleaseShowResponse): string[] {
  return sortEpisodeNumbers(Object.values(details.episode)
    .filter((release) => release.downloads.some((download) => download.magnet))
    .map((release) => release.episode));
}

export function invitationEpisode(
  series: Series,
  details: SubsPleaseShowResponse,
  episode: string,
  quality: PlaybackQuality
): EpisodePlaybackRequest {
  if (series.anilistId && details.metadata_id && series.anilistId !== details.metadata_id) {
    throw new Error('The provider returned a different series.');
  }
  const release = Object.values(details.episode).find((item) => item.episode === episode);
  const download = release && preferredDownload(release, quality);
  if (!release || !download?.magnet) throw new Error('Choose an available episode.');
  const request = {
    slug: details.slug || series.slug,
    anilistId: details.metadata_id ?? series.anilistId,
    title: details.title || series.title,
    imageUrl: details.image_url || series.imageUrl,
    episode, ...playbackSource(release, download)
  };
  if (!roomMediaFrom(request)) throw new Error('This release cannot be shared with a room.');
  return request;
}
