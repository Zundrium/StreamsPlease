import { MAX_PARTICIPANTS, type RoomMedia } from '$lib/room/protocol';
import { friendId } from '$lib/social/codes';
import { markSeries, parseMarks, sameSeries, sharedPosition, type WatchMark } from '$lib/social/watching';
import type { Friend, Series } from '$lib/social/types';
import type { EpisodeIdentity, EpisodePlaybackRequest } from '$lib/player/types';
import type { SocialSession } from '$lib/social/session.svelte';

type Identity = Pick<Series, 'slug' | 'anilistId'>;
type SharedSeriesOptions = {
  members: () => readonly string[];
  media: () => RoomMedia | null;
  savedPosition: (episode: EpisodeIdentity) => number;
  follow: (series: Series) => boolean;
};

export class SharedSeries {
  marks = $state.raw<WatchMark[]>([]);
  private readonly social: SocialSession;
  private readonly options: SharedSeriesOptions;

  constructor(social: SocialSession, options: SharedSeriesOptions) {
    this.social = social;
    this.options = options;
  }

  private get storageKey(): string {
    return 'streamsplease.watching.v1.' + this.social.id;
  }

  load() {
    try {
      const raw: unknown = JSON.parse(window.localStorage.getItem(this.storageKey) ?? '[]');
      this.marks = parseMarks(raw, this.social.friends.map((friend) => friendId(friend.code)));
    } catch {
      this.marks = [];
    }
  }

  private save(marks: WatchMark[]): void {
    if (marks === this.marks || !this.social.id) return;
    this.marks = marks;
    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(marks));
    } catch {
      this.social.notify('Your shared progress could not be saved on this device.', true);
    }
  }

  markFor(series: Identity): WatchMark | undefined {
    return this.marks.find((mark) => sameSeries(mark, series));
  }

  missing(series: Identity): Friend[] {
    const present = this.options.members();
    return (this.markFor(series)?.members ?? []).filter((id) => !present.includes(id))
      .map((id) => this.social.friend(id)).filter((friend) => friend !== undefined);
  }

  names(members: string[]): string {
    return members.map((id) => this.social.friend(id)?.name).filter(Boolean).join(', ');
  }

  badge(series: Series): string {
    return this.names(this.markFor(series)?.members ?? []);
  }

  async sync(series: Series, friend: Friend): Promise<void> {
    const { title, slug, imageUrl, anilistId } = series;
    if ((this.markFor(series)?.members.length ?? 0) >= MAX_PARTICIPANTS - 1) {
      this.social.notify('This series is already synced with the maximum number of friends.', true);
      return;
    }
    const shared = { title, slug, imageUrl, ...(anilistId ? { anilistId } : {}) };
    if (await this.social.send(friend.code, { type: 'sync', series: shared })) this.link(shared, friendId(friend.code));
  }

  link(series: Series, id: string): void {
    const members = [...new Set([...(this.markFor(series)?.members ?? []), id])];
    this.save(markSeries(this.marks, series, members));
    if (!this.markFor(series)?.members.includes(id)) {
      this.social.notify(`${series.title} could not be synced.`, true);
      return;
    }
    this.options.follow(series);
    this.social.notify(`${series.title} is now synced with ${this.names([id])}.`);
  }

  unsync(series: Series, id: string): void {
    this.save(this.marks.flatMap((mark) => sameSeries(mark, series) ? this.without(mark, id) : mark));
    this.social.notify(`${series.title} is no longer synced with ${this.names([id])}.`);
  }

  private without(mark: WatchMark, id: string): WatchMark[] {
    const members = mark.members.filter((member) => member !== id);
    return members.length ? [{ ...mark, members }] : [];
  }

  removeFriend(id: string) {
    this.save(this.marks.flatMap(mark => this.without(mark, id)));
  }

  record(episode: EpisodePlaybackRequest, position: number, duration: number): void {
    const media = this.options.media();
    if (!media || media.magnet !== episode.magnet || media.episode !== episode.episode
      || !sameSeries(media, episode)) return;
    const mark = this.markFor(episode);
    if (!mark || this.missing(episode).length) return;
    this.save(markSeries(this.marks, episode, mark.members, { episode: episode.episode, position, duration }));
  }

  resume(episode: EpisodeIdentity): number {
    return sharedPosition(this.markFor(episode), episode.episode) || this.options.savedPosition(episode);
  }
}
