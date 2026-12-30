import type { EpisodeIdentity, EpisodePlaybackRequest } from '$lib/player/types';
import { MAX_QUEUE_ITEMS } from '$lib/room/protocol';
import { isSameEpisode } from '$lib/room/queue';
import type { RoomSession } from '$lib/room/session.svelte';
import type { SharedSeries } from '$lib/social/shared-series.svelte';
import type { SocialSession } from '$lib/social/session.svelte';
import type { Series } from '$lib/social/types';
import { friendNames } from '$lib/social/watching';
import { mediaLabel } from '$lib/torrent/media';

export type Placement = 'play' | 'queue' | 'queued' | 'current';

type PlayingEpisode = Series & { episode: string };

export type QueuePlayback = {
  occupiedBy: () => PlayingEpisode | null;
  play: (episode: EpisodePlaybackRequest) => Promise<void>;
  stop: () => Promise<void>;
};

type QueueRoom = Pick<RoomSession, 'role' | 'active' | 'queue' | 'roomState' | 'error' | 'selfId' | 'generation' |
  'playQueued' | 'takeQueued' | 'stop' | 'enqueue' | 'dequeue'>;
type QueueOptions = QueuePlayback & { room: QueueRoom; social: Pick<SocialSession, 'notify'> };

export class QueueActions {
  private readonly room: QueueRoom;
  private readonly social: QueueOptions['social'];
  private readonly series: Pick<SharedSeries, 'missing'>;
  private readonly playback: QueuePlayback;
  private seenQueue: { room: number; item: number } | undefined;

  constructor(options: QueueOptions, series: Pick<SharedSeries, 'missing'>) {
    this.room = options.room;
    this.social = options.social;
    this.playback = options;
    this.series = series;
  }

  get current(): PlayingEpisode | null {
    return this.playback.occupiedBy();
  }

  get canChangeEpisode(): boolean {
    return this.room.role !== 'guest';
  }

  placement(episode: EpisodeIdentity): Placement {
    const { current } = this;
    if (current && isSameEpisode(current, episode)) return 'current';
    if (!current && this.canChangeEpisode) return 'play';
    return this.isQueued(episode) ? 'queued' : 'queue';
  }

  play(id = this.room.queue?.[0]?.id): void {
    if (id === undefined || !this.canChangeEpisode) return;
    if (this.room.active) return this.room.playQueued(id);
    const media = this.room.takeQueued(id);
    if (media) void this.playback.play(media);
  }

  removeCurrent(): void {
    if (!this.canChangeEpisode) return;
    if (this.room.queue?.length) this.play();
    else if (this.room.roomState?.media) this.room.stop();
    else void this.playback.stop();
  }

  private isQueued(episode: EpisodeIdentity): boolean {
    return this.room.queue?.some((item) => isSameEpisode(item, episode)) ?? false;
  }

  add(episode: EpisodePlaybackRequest): boolean {
    const label = mediaLabel(episode);
    if (!this.canEnqueue(episode, label)) return false;
    if (this.room.enqueue(episode)) {
      this.social.notify(`${label} was added to the queue.`);
      return true;
    }
    this.social.notify(this.room.error || 'The episode was not added. Try again in a moment.', true);
    return false;
  }

  private canEnqueue(episode: EpisodePlaybackRequest, label: string): boolean {
    const playing = this.current;
    const missing = this.series.missing(episode);
    if (missing.length) {
      this.social.notify(`${episode.title} is synced with ${friendNames(missing)}. They need to be in this room to play it.`, true);
    } else if (playing && isSameEpisode(playing, episode)) this.social.notify(`${label} is already playing.`);
    else if (this.isQueued(episode)) this.social.notify(`${label} is already in the queue.`);
    else if ((this.room.queue?.length ?? 0) >= MAX_QUEUE_ITEMS) {
      this.social.notify('The queue is full. Remove an episode first.', true);
    } else return true;
    return false;
  }

  remove(id: number): void {
    if (!this.room.dequeue(id)) this.social.notify('The episode was not removed. Try again in a moment.', true);
  }

  announceAdditions(): void {
    const { queue, selfId, generation } = this.room;
    const newest = queue?.at(-1);
    const seen = this.seenQueue?.room === generation ? this.seenQueue.item : undefined;
    this.seenQueue = queue ? { room: generation, item: Math.max(seen ?? 0, newest?.id ?? 0) } : undefined;
    if (seen === undefined || !newest || newest.id <= seen || newest.addedBy === selfId) return;
    this.social.notify(`${newest.addedByName} added ${mediaLabel(newest)} to the queue.`);
  }

  dropUnavailable(): void {
    if (this.room.role !== 'host') return;
    for (const item of this.room.queue ?? []) {
      const missing = this.series.missing(item);
      if (missing.length && this.room.dequeue(item.id)) {
        this.social.notify(`${item.title} left the queue. It is synced with ${friendNames(missing)}, who is not in this room.`, true);
      }
    }
  }
}
