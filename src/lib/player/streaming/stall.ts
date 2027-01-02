import type { TorrentStats } from '$lib/torrent/types';

const STALL_MS = 20_000;
const RECONNECT_INTERVAL_MS = 60_000;

export class StallDetector {
  private fetched = 0;
  private reconnectAt = Date.now() + STALL_MS;

  shouldReconnect(stats: TorrentStats, buffering: boolean): boolean {
    const now = Date.now();
    if (this.receivedData(stats) || stats.state === 'initializing') this.reconnectAt = now + STALL_MS;
    if (!buffering || stats.finished || stats.state !== 'live' || now < this.reconnectAt) return false;
    this.reconnectAt = now + RECONNECT_INTERVAL_MS;
    return true;
  }

  // The engine counts from zero again after a reconnect, so a lower total can also be new data.
  private receivedData({ live }: TorrentStats): boolean {
    const previous = this.fetched;
    this.fetched = live?.fetched_bytes ?? 0;
    return this.fetched > 0 && this.fetched !== previous;
  }
}
