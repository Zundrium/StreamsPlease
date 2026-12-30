import { isRecord } from '$lib/shared/guards';
import { playbackSource, preferredDownload } from '$lib/catalog/media';
import { sortEpisodeNumbers } from '$lib/library/episode-order';
import { WATCHED_PROGRESS_RATIO } from '$lib/library/resume';
import { sameEpisode } from '$lib/player/episodes/next-episode';
import { MAX_PARTICIPANTS, MAX_POSITION_SECONDS, roomMediaFrom } from '$lib/room/protocol';
import { isDeviceId } from '$lib/social/codes';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { PlaybackQuality } from '$lib/settings/types';
import type { Friend, Series } from '$lib/social/types';
import type { ShowDetails } from '$lib/catalog/types';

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

export function friendNames(people: readonly Friend[]): string {
  return people.map((friend) => friend.name).join(', ');
}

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
    mergeMark(marks, mark, members);
  }
  return marks;
}

function mergeMark(marks: WatchMark[], mark: WatchMark, members: string[]): void {
  const index = marks.findIndex((other) => sameSeries(other, mark));
  if (index < 0) {
    marks.push({ ...mark, members });
    return;
  }
  const merged = [...new Set([...marks[index].members, ...members])].slice(0, MAX_PARTICIPANTS - 1).sort();
  marks[index] = { ...marks[index], members: merged };
}

type Progress = { episode: string; position: number; duration: number };

function watchProgress(previous?: WatchMark, progress?: Progress) {
  const episode = progress?.episode ?? previous?.episode ?? '';
  const position = progress ? Math.floor(progress.position) : previous?.position ?? 0;
  const completed = progress
    ? progress.duration > 0 && position >= progress.duration * WATCHED_PROGRESS_RATIO
    : previous?.completed ?? false;
  return { episode, position: completed ? 0 : position, completed };
}

function unchanged(previous: WatchMark, mark: WatchMark): boolean {
  return sameGroup(previous.members, mark.members) && previous.episode === mark.episode &&
    previous.position === mark.position && previous.completed === mark.completed &&
    previous.anilistId === mark.anilistId && previous.slug === mark.slug;
}

export function markSeries(
  marks: WatchMark[],
  series: Series,
  members: readonly string[],
  progress?: Progress
): WatchMark[] {
  const previous = marks.find((item) => sameSeries(item, series));
  const mark = parseMark({
    slug: series.slug, anilistId: series.anilistId ?? previous?.anilistId, members,
    ...watchProgress(previous, progress)
  });
  if (!mark || (previous && unchanged(previous, mark))) return marks;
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

export function playableEpisodes(details: ShowDetails): string[] {
  return sortEpisodeNumbers(Object.values(details.episode)
    .filter((release) => release.downloads.some((download) => download.magnet))
    .map((release) => release.episode));
}

export function verifySeries(series: Series, details: ShowDetails): void {
  if (series.anilistId && details.metadata_id && series.anilistId !== details.metadata_id) {
    throw new Error('The provider returned a different series.');
  }
}

function invitationSource(details: ShowDetails, episode: string, quality: PlaybackQuality) {
  const release = Object.values(details.episode).find((item) => item.episode === episode);
  const download = release && preferredDownload(release, quality);
  if (!release || !download?.magnet) throw new Error('Choose an available episode.');
  return playbackSource(release, download);
}

function invitationSeries(series: Series, details: ShowDetails): Series {
  return {
    slug: details.slug || series.slug,
    anilistId: details.metadata_id ?? series.anilistId,
    title: details.title || series.title,
    imageUrl: details.image_url || series.imageUrl
  };
}

export function invitationEpisode(
  series: Series,
  details: ShowDetails,
  episode: string,
  quality: PlaybackQuality
): EpisodePlaybackRequest {
  verifySeries(series, details);
  const source = invitationSource(details, episode, quality);
  const request = { ...invitationSeries(series, details), episode, ...source };
  if (!roomMediaFrom(request)) throw new Error('This release cannot be shared with a room.');
  return request;
}
