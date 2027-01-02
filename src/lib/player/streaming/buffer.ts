import type { PlaybackState } from '$lib/player/types';
import { bufferedSecondsAhead, videoDownloaded } from '$lib/torrent/media';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';

const MIB = 2 ** 20;
const WINDOW_MS = 30_000;
const MAX_GAP_MS = 10_000;
const NO_DATA_MS = 10_000;
const STALL_MS = 2_000;
const RATE_MARGIN = 1.1;
const LIMIT_MARGIN = 1.2;
const LIMITS = [
  { level: 'red', seconds: 60 }, { level: 'orange', seconds: 300 }, { level: 'yellow', seconds: 600 }
] as const;

export type BufferLevel = typeof LIMITS[number]['level'];
export type BufferWarning = { level: BufferLevel; label: string; slow: boolean };
export type BufferSample = {
  ahead: number | null;
  position: number;
  duration: number;
  speed: number;
  fileBytes: number;
  bytesPerSecond: number;
  downloaded: boolean;
  buffering: boolean;
};

export function bufferSample(
  stats: TorrentStats, torrent: CurrentTorrent | null, playback: PlaybackState, position: number, buffering: boolean
): BufferSample {
  const { duration, speed } = playback;
  return {
    position, duration, speed, buffering,
    ahead: bufferedSecondsAhead(stats, torrent, duration, position),
    fileBytes: torrent?.video.length ?? 0,
    // librqbit names this field mbps but fills it with MiB per second.
    bytesPerSecond: (stats.live?.download_speed.mbps ?? 0) * MIB,
    downloaded: videoDownloaded(stats, torrent)
  };
}

export class BufferMonitor {
  private rates: { at: number; value: number }[] = [];
  private level: BufferLevel | null = null;
  private dataAt = 0;
  private playedAt = 0;

  update(sample: BufferSample, now = Date.now()): BufferWarning | null {
    this.record(sample, now);
    const stuck = sample.buffering && now - this.playedAt >= STALL_MS;
    const slow = this.isSlow(sample, now);
    this.level = this.judge(sample, stuck, slow);
    return this.level && { level: this.level, label: this.label(sample.ahead ?? 0, stuck, now), slow };
  }

  private record({ bytesPerSecond, buffering }: BufferSample, now: number) {
    const last = this.rates.at(-1);
    if (!last || now - last.at > MAX_GAP_MS) {
      this.rates = [];
      this.dataAt = now;
      this.playedAt = now;
    }
    this.rates.push({ at: now, value: bytesPerSecond });
    while (this.rates.length > 1 && this.rates[1].at <= now - WINDOW_MS) this.rates.shift();
    if (bytesPerSecond > 0) this.dataAt = now;
    if (!buffering) this.playedAt = now;
  }

  private judge({ downloaded, ahead }: BufferSample, stuck: boolean, slow: boolean): BufferLevel | null {
    if (downloaded) return null;
    if (stuck) return 'red';
    return slow ? this.levelFor(ahead ?? 0) : null;
  }

  private isSlow(sample: BufferSample, now: number) {
    const { downloaded, ahead, position, duration } = sample;
    if (downloaded || ahead === null || duration <= 0 || duration - position - ahead <= 1) return false;
    return !this.keepsUp(sample, ahead, now);
  }

  private keepsUp({ position, duration, speed, fileBytes }: BufferSample, ahead: number, now: number) {
    if (now - this.rates[0].at < WINDOW_MS) return true;
    const average = this.rates.reduce((sum, rate) => sum + rate.value, 0) / this.rates.length;
    const needed = (fileBytes / duration) * speed;
    const remaining = duration - position;
    const margin = this.level ? RATE_MARGIN : 1;
    return ahead + (average / needed) * remaining >= remaining * margin;
  }

  private levelFor(ahead: number): BufferLevel | null {
    const held = LIMITS.findIndex(({ level }) => level === this.level);
    const limit = LIMITS.find(({ seconds }, index) =>
      ahead < seconds * (held >= 0 && index >= held ? LIMIT_MARGIN : 1));
    return limit?.level ?? null;
  }

  private label(ahead: number, stuck: boolean, now: number) {
    const minutes = Math.floor(ahead / 60);
    const ready = minutes ? `${minutes} min ready` : 'under 1 min ready';
    if (now - this.dataAt >= NO_DATA_MS) return minutes ? `Download stalled · ${ready}` : 'Download stalled';
    return `Slow download · ${stuck ? 'buffering' : ready}`;
  }
}
