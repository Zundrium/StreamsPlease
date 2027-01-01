import type { EpisodeIdentity } from '$lib/player/types';
import { sameEpisode } from '$lib/player/episodes/next-episode';
import { MAX_QUEUE_ITEMS, type QueueItem, type RoomMedia } from '$lib/room/protocol';
import { sameSeries } from '$lib/social/watching';

export function isSameEpisode(left: EpisodeIdentity, right: EpisodeIdentity): boolean {
  return sameSeries(left, right) && sameEpisode(left.episode, right.episode);
}

export class WatchQueue {
  items: QueueItem[] = [];
  private readonly releases = new Map<number, RoomMedia>();
  private lastId = 0;

  add(media: RoomMedia, addedBy: number, addedByName: string): boolean {
    if (this.items.length >= MAX_QUEUE_ITEMS || this.items.some((item) => isSameEpisode(item, media))) return false;
    const { magnet: _magnet, quality: _quality, seeders: _seeders, ...episode } = media;
    this.lastId += 1;
    this.items = [...this.items, { ...episode, id: this.lastId, addedBy, addedByName }];
    this.releases.set(this.lastId, media);
    return true;
  }

  find(id: number): RoomMedia | undefined {
    return this.releases.get(id);
  }

  remove(id: number, addedBy?: number): boolean {
    return this.keep((item) => item.id !== id || (addedBy !== undefined && item.addedBy !== addedBy));
  }

  removeEpisode(media: RoomMedia): boolean {
    return this.keep((item) => !isSameEpisode(item, media));
  }

  claim(name: string): void {
    this.items = this.items.map((item) => ({ ...item, addedBy: 0, addedByName: name }));
  }

  private keep(wanted: (item: QueueItem) => boolean): boolean {
    const removed = this.items.filter((item) => !wanted(item));
    if (!removed.length) return false;
    this.items = this.items.filter(wanted);
    for (const { id } of removed) this.releases.delete(id);
    return true;
  }
}
