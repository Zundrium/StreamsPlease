import { Generation } from '$lib/async/generation';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';
import type { Phase } from '$lib/player/types';

export type StreamPhase = Extract<Phase, 'buffering' | 'ready' | 'error'>;
export const START_BYTES = 1024 * 1024;

export type StreamLifecycleOptions = {
  minStartBytes: number;
  retryDelayMs: number;
  maxFailures: number;
  watchdogMs: number;
  waitForData?: () => boolean;
  onWait?: () => void;
  phase: () => Phase;
  onPhase: (phase: StreamPhase, error?: string) => void;
};

export function selectedFileProgress(stats: TorrentStats | null): number {
  if (!stats || stats.state === 'initializing') return 0;
  return stats.file_bytes ?? stats.progress_bytes;
}

export function sameStats(left: TorrentStats | null, right: TorrentStats): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export class StreamLifecycle {
  private readonly options: StreamLifecycleOptions;
  private torrentValue: CurrentTorrent | null = null;
  private statsValue: TorrentStats | null = null;
  private started = false;
  private failures = 0;
  private retryAt = 0;
  private pausedForCache = false;
  private bufferingSince = 0;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private readonly attempts = new Generation();

  constructor(options: StreamLifecycleOptions) {
    this.options = options;
  }

  get torrent(): CurrentTorrent | null {
    return this.torrentValue;
  }

  get stats(): TorrentStats | null {
    return this.statsValue;
  }

  get bufferingStartedAt(): number {
    return this.bufferingSince;
  }

  get livePeers(): number {
    return this.statsValue?.live?.peers ?? 0;
  }

  get awaitingFirstAttempt(): boolean {
    return this.torrentValue !== null && !this.started && this.failures === 0;
  }

  begin(torrent: CurrentTorrent | null): void {
    this.torrentValue = torrent;
    this.statsValue = null;
    this.restart();
  }

  updateStats(stats: TorrentStats): void {
    this.statsValue = stats;
  }

  isCurrent(attempt: number): boolean {
    return this.attempts.isCurrent(attempt);
  }

  claimAttempt(): number | null {
    if (this.started || this.failures >= this.options.maxFailures || Date.now() < this.retryAt) return null;
    return this.claimRetry();
  }

  restart(): void {
    this.bufferingSince = Date.now();
    this.suspend();
    this.pausedForCache = false;
    this.started = false;
    this.failures = 0;
    this.retryAt = 0;
  }

  claimRetry(): number | null {
    const stats = this.statsValue;
    if (!this.torrentValue || !stats || (stats.state !== 'live' && stats.state !== 'paused')) return null;
    const enoughBuffered = stats.finished || selectedFileProgress(stats) >= this.options.minStartBytes;
    return enoughBuffered ? this.claim() : null;
  }

  suspend(): void {
    this.attempts.next();
    this.clearWatchdog();
  }

  fail(message: string, attempt = this.attempts.current): void {
    if (!this.torrentValue || !this.attempts.isCurrent(attempt)) return;
    this.suspend();
    this.pausedForCache = false;
    this.started = false;
    this.failures += 1;
    if (this.failures >= this.options.maxFailures) return this.giveUp(message);
    this.retryAt = Date.now() + this.options.retryDelayMs;
    this.bufferingSince = Date.now();
    this.options.onPhase('buffering', '');
  }

  private giveUp(message: string) {
    this.retryAt = Number.POSITIVE_INFINITY;
    this.options.onPhase('error', `${message} The local stream was attempted ${this.options.maxFailures} times.`);
  }

  markReady(): void {
    if (!this.torrentValue || !this.started) return;
    this.clearWatchdog();
    this.pausedForCache = false;
    this.failures = 0;
    this.retryAt = 0;
    this.options.onPhase('ready', '');
  }

  fileStarted(): void {
    if (!this.torrentValue) return;
    this.bufferingSince = Date.now();
    this.startBuffering();
  }

  cacheStateChanged(paused: boolean, hasProgress: boolean): void {
    if (!this.torrentValue || !this.started) return;
    if (paused) {
      if (this.options.phase() !== 'buffering') this.bufferingSince = Date.now();
      return this.startBuffering();
    }
    this.pausedForCache = false;
    if (hasProgress) this.markReady();
  }

  progressObserved(): void {
    if (!this.pausedForCache) this.markReady();
  }

  dispose(): void {
    this.begin(null);
  }

  private claim(): number {
    this.started = true;
    return this.attempts.next();
  }

  private startBuffering() {
    this.pausedForCache = true;
    this.options.onPhase('buffering');
    this.armWatchdog();
  }

  private armWatchdog(attempt = this.attempts.current): void {
    this.clearWatchdog();
    this.watchdog = setTimeout(() => {
      this.watchdog = null;
      if (!this.attempts.isCurrent(attempt) || this.options.phase() !== 'buffering' || !this.started) {
        return;
      }
      if (this.options.waitForData?.()) return this.keepWaiting(attempt);
      this.fail('mpv kept waiting for video data from the local torrent stream.', attempt);
    }, this.options.watchdogMs);
  }

  private keepWaiting(attempt: number): void {
    this.armWatchdog(attempt);
    this.options.onWait?.();
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.watchdog = null;
  }
}
