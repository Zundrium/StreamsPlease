import * as libmpv from 'tauri-plugin-libmpv-api';
import type { MpvEvent, MpvEventFromProperties, VideoMarginRatio } from 'tauri-plugin-libmpv-api';
import { OperationTracker } from '$lib/async/operation-tracker';
import { startPolling } from '$lib/async/polling';
import { callBackend, isAndroid, isTauri } from '$lib/backend/invoke';
import type { RuntimeInfo } from '$lib/backend/runtime';
import { androidPlayer } from '$lib/player/android/player-adapter';
import { HIDDEN_VIDEO_MARGINS } from '$lib/player/controls/viewport';
import { SeekScheduler } from '$lib/player/controls/seek-scheduler';
import { normalizeChapters, type EpisodeChapter } from '$lib/player/episodes/segments';
import { MpvClient } from '$lib/player/mpv/client';
import { MPV_WINDOW_LABEL, OBSERVED_PROPERTIES, mpvInitialOptions, type ObservedProperty } from '$lib/player/mpv/options';
import { normalizeTracks, selectedTracks, type MpvTrack } from '$lib/player/mpv/tracks';
import { applyPlaybackProperty, reconcileSeekTarget, signalsPlaybackProgress } from '$lib/player/playback-state';
import { sameStats, StreamLifecycle } from '$lib/player/streaming/lifecycle';
import { openEpisodeStream } from '$lib/player/streaming/open-episode';
import type { EpisodePlaybackRequest, Phase, PlaybackState } from '$lib/player/types';
import { localNow } from '$lib/room/clock';
import type { SubtitleLanguage } from '$lib/settings/types';
import { errorMessage } from '$lib/shared/errors';
import { TorrentSession } from '$lib/torrent/session';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';

export type PropertyEvent = MpvEventFromProperties<ObservedProperty>;
type MediaOwner = 'episode' | 'trailer' | 'transition';
type EngineBindings = {
  language: () => SubtitleLanguage;
  margins: () => VideoMarginRatio | null;
  startPaused: () => boolean;
  onClear: () => void;
  trailerActive: () => boolean;
  trailerEvent: (event: MpvEvent) => void;
  trailerProperty: (event: PropertyEvent) => void;
};

const PLAYBACK_START_TIMEOUT_MS = 20_000;
const TORRENT_STATUS_INTERVAL_MS = 1_000;
const START_STATUS_INTERVAL_MS = 150;
const START_STATUS_WINDOW_MS = 30_000;
const SEEK_LANDING_TIMEOUT_MS = 1_500;

export class EpisodeEngine {
  private readonly bindings: EngineBindings;
  private pendingStart = 0;
  private pendingEpisode = '';
  private startTime = 0;
  owner: MediaOwner = 'episode';
  runtime = $state<RuntimeInfo | null>(null);
  phase = $state<Phase>('idle');
  error = $state('');
  frameShown = $state(false);
  current = $state<CurrentTorrent | null>(null);
  stats = $state.raw<TorrentStats | null>(null);
  tracks = $state<MpvTrack[]>([]);
  chapters = $state.raw<EpisodeChapter[]>([]);
  seekTarget = $state<number | null>(null);
  sampledAt = $state(0);
  private readonly properties = $state<PlaybackState>({
    paused: true, time: 0, duration: 0, volume: 80, muted: false, speed: 1
  });
  readonly time = $derived(this.seekTarget ?? this.playback.time);
  readonly live = $derived(Boolean(this.current) && this.phase !== 'error' && this.frameShown);
  readonly operations = new OperationTracker();
  readonly mobile = isAndroid() ? androidPlayer(action => callBackend('mobile_player', { action })) : null;
  readonly mpv = new MpvClient(this.mobile?.api ?? libmpv, {
    windowLabel: MPV_WINDOW_LABEL,
    observedProperties: OBSERVED_PROPERTIES,
    enabled: isTauri,
    initialOptions: () => mpvInitialOptions(this.bindings.language()),
    initialMargins: () => this.owner === 'transition' ? HIDDEN_VIDEO_MARGINS : this.bindings.margins(),
    onProperty: event => this.onProperty(event),
    onEvent: event => this.onEvent(event),
    loadTimeoutMs: 8_000
  });

  readonly stream = new StreamLifecycle({
    minStartBytes: 1024 * 1024,
    retryDelayMs: 5_000,
    maxFailures: 3,
    watchdogMs: PLAYBACK_START_TIMEOUT_MS,
    phase: () => this.phase,
    onPhase: (phase, message) => {
      if (phase === 'ready') {
        this.startTime = 0;
        this.frameShown = true;
      }
      this.phase = phase;
      if (message !== undefined) this.error = message;
    }
  });

  readonly seeks = new SeekScheduler({
    perform: target => this.mpv.run(player => player.seek(target)),
    canSeek: () => this.ownsPlayer,
    landingTimeoutMs: SEEK_LANDING_TIMEOUT_MS,
    onError: (target, reason) => {
      if (this.seekTarget !== target) return;
      this.seekTarget = null;
      this.error = `Seek could not be completed: ${errorMessage(reason)}`;
    },
    track: operation => this.operations.track(operation)
  });

  readonly torrents = new TorrentSession({
    addMagnet: (magnet, episode) => callBackend('add_magnet', { magnet, episode }),
    release: async id => {
      if (isTauri()) await callBackend('release_torrent', { id });
    }
  }, {
    stopPlayback: async () => {
      this.clear();
      if (isTauri() && this.owner === 'episode' && this.mpv.ready) await this.mpv.run(player => player.stop());
    },
    onCleared: () => this.bindings.onClear(),
    onStarted: (torrent, isCurrent) => this.begin(torrent, isCurrent)
  });

  constructor(bindings: EngineBindings) {
    this.bindings = bindings;
    $effect(() => this.poll(this.current));
    $effect(() => this.maybeOpen(this.current, this.stats));
    $effect(() => this.previewClock());
  }

  get playback(): PlaybackState {
    return this.properties;
  }

  set playback(playback: PlaybackState) {
    Object.assign(this.properties, playback);
  }

  get ownsPlayer() {
    return Boolean(this.current) && this.owner === 'episode';
  }

  private poll(torrent: CurrentTorrent | null) {
    if (!torrent) return;
    const { id, fileId } = torrent;
    return startPolling(async isActive => {
      const stats = await callBackend('torrent_status', { id, fileId }).catch(() => null);
      if (!isActive() || this.torrents.current?.id !== id) return false;
      if (!stats) return;
      this.stream.updateStats(stats);
      this.publish(stats);
      if (stats.state === 'error' && stats.error) this.fail(`Torrent-engine: ${stats.error}`);
    }, () => this.statusInterval);
  }

  private get statusInterval() {
    const starting = isTauri() && this.owner === 'episode' && this.stream.awaitingFirstAttempt &&
      Date.now() - this.stream.bufferingStartedAt < START_STATUS_WINDOW_MS;
    return starting ? START_STATUS_INTERVAL_MS : TORRENT_STATUS_INTERVAL_MS;
  }

  private publish(stats: TorrentStats) {
    if (this.phase === 'buffering' || !sameStats(this.stats, stats)) this.stats = stats;
  }

  private maybeOpen(torrent: CurrentTorrent | null, stats: TorrentStats | null) {
    if (!isTauri() || this.owner !== 'episode' || this.bindings.trailerActive() || !torrent || !stats) return;
    const attempt = this.stream.claimAttempt();
    if (attempt !== null) void this.open(torrent, attempt);
  }

  private previewClock() {
    if (isTauri() || !this.current || this.playback.paused || !this.playback.duration) return;
    const timer = window.setInterval(() => {
      const { time, duration } = this.playback;
      const next = Math.min(duration, time + 0.25);
      this.playback = { ...this.playback, time: next, paused: next >= duration };
      this.sampledAt = localNow();
    }, 250);
    return () => window.clearInterval(timer);
  }

  private onProperty(event: PropertyEvent) {
    if (this.owner === 'trailer') return this.bindings.trailerProperty(event);
    if (this.owner !== 'episode') return;
    if (event.name === 'chapter-list') this.chapters = this.current ? normalizeChapters(event.data) : [];
    else if (event.name === 'track-list') this.tracks = normalizeTracks(event.data);
    else if (event.name === 'paused-for-cache') {
      this.stream.cacheStateChanged(Boolean(event.data), this.playback.duration > 0 || this.playback.time > 0);
    } else this.updatePlayback(event);
  }

  private updatePlayback(event: PropertyEvent) {
    this.playback = applyPlaybackProperty(this.playback, event.name, event.data);
    if (event.name === 'time-pos') {
      this.sampledAt = localNow();
      if (this.seeks.pendingTarget === null) this.seekTarget = reconcileSeekTarget(this.seekTarget, this.playback.time);
    }
    if (signalsPlaybackProgress(event.name, event.data)) this.stream.progressObserved();
  }

  private onEvent(event: MpvEvent) {
    if (this.owner === 'trailer') return this.bindings.trailerEvent(event);
    if (this.owner !== 'episode') return;
    if (event.event === 'start-file') {
      this.chapters = [];
      this.stream.fileStarted();
    }
    if (event.event === 'playback-restart') {
      this.seeks.landed();
      this.stream.markReady();
    }
    if (event.event === 'end-file' && event.reason === 'error') {
      this.stream.fail('mpv could not open the local torrent stream yet.');
    }
  }

  private open(torrent: CurrentTorrent, attempt: number): Promise<void> {
    const opening = openEpisodeStream(torrent, this.streamOptions(attempt));
    return this.operations.track(opening).catch(reason => this.stream.fail(errorMessage(reason), attempt));
  }

  readonly streamUrl = ({ id, fileId }: CurrentTorrent) => callBackend('stream_url', { id, fileId });

  private streamOptions(attempt: number) {
    return {
      mpv: this.mpv,
      streamUrl: this.streamUrl,
      isActive: () => this.stream.isCurrent(attempt) && this.owner === 'episode',
      isReady: () => this.phase === 'ready',
      markReady: () => this.stream.markReady(),
      margins: this.bindings.margins,
      resumeAt: () => this.seekTarget ?? Math.max(this.playback.time, this.startTime),
      startPaused: this.bindings.startPaused,
      livePeers: () => this.stream.livePeers,
      startTimeoutMs: PLAYBACK_START_TIMEOUT_MS, probeIntervalMs: 250
    };
  }

  private clear() {
    this.stream.begin(null);
    this.seeks.invalidate();
    this.frameShown = false;
    this.current = null;
    this.stats = null;
    this.tracks = [];
    this.chapters = [];
    this.seekTarget = null;
    this.startTime = 0;
  }

  private async begin(torrent: CurrentTorrent, isCurrent: () => boolean) {
    this.stream.begin(torrent);
    this.chapters = [];
    this.stats = null;
    this.frameShown = false;
    this.current = torrent;
    this.phase = 'buffering';
    this.startTime = this.pendingStart;
    this.pendingStart = 0;
    this.playback = { ...this.playback, paused: this.bindings.startPaused(), time: this.startTime, duration: 0 };
    if (isTauri()) await this.mpv.ensure();
    else await this.preview(torrent, isCurrent);
  }

  private async preview(torrent: CurrentTorrent, isCurrent: () => boolean) {
    const { PREVIEW_DURATION, previewChapters, previewTracks } = await import('$lib/backend/preview/playback');
    if (!isCurrent() || this.stream.torrent !== torrent || this.owner !== 'episode') return;
    this.tracks = previewTracks();
    this.chapters = previewChapters(this.pendingEpisode);
    this.playback = { ...this.playback, duration: PREVIEW_DURATION, paused: this.bindings.startPaused() };
    this.frameShown = true;
    this.phase = 'ready';
  }

  fail(message: string): false {
    this.error = message;
    this.phase = 'error';
    return false;
  }

  async start(request: EpisodePlaybackRequest, startAt: number) {
    this.error = '';
    this.pendingStart = startAt;
    this.pendingEpisode = request.episode;
    const magnet = request.magnet.trim();
    if (!magnet.startsWith('magnet:?')) return this.fail('Enter a valid magnet link.');
    if (isTauri() && this.runtime && !this.runtime.mpvAvailable) {
      return this.fail('The bundled libmpv runtime is missing. Reinstall StreamsPlease or run the libmpv setup step.');
    }
    this.phase = 'connecting';
    void this.mpv.ensure().catch(() => undefined);
    return this.torrents.start(magnet, request.episode || undefined)
      .then(result => result.status === 'started')
      .catch(reason => this.fail(errorMessage(reason)));
  }

  async reopen() {
    if (isTauri() && this.current && this.phase !== 'connecting') await this.retry(this.current);
  }

  async retry(torrent: CurrentTorrent) {
    this.error = '';
    this.stream.restart();
    this.phase = 'buffering';
    if (!isTauri()) return;
    const attempt = this.stream.claimRetry();
    if (attempt !== null) await this.open(torrent, attempt);
  }

  scheduleSeek = (time: number) => {
    if (!this.current || this.playback.duration <= 0) return;
    const target = Math.max(0, Math.min(this.playback.duration, time));
    if (!isTauri()) {
      this.playback = { ...this.playback, time: target };
      this.seekTarget = null;
      return;
    }
    this.seekTarget = target;
    this.seeks.schedule(target);
  };

  async setPaused(paused: boolean) {
    if (isTauri()) await this.mpv.run(player => player.setFlag('pause', paused));
    this.playback = { ...this.playback, paused };
  }

  async setSpeed(speed: number) {
    this.playback = { ...this.playback, speed };
    if (isTauri()) await this.mpv.run(player => player.setNumber('speed', speed));
  }

  async selectTrack(property: 'sid' | 'aid', value: string) {
    const choice = value === 'no' ? 'no' : Number(value);
    if (choice !== 'no' && !Number.isSafeInteger(choice)) return;
    const previous = this.tracks;
    this.tracks = selectedTracks(previous, property, choice);
    if (!isTauri()) return;
    const optimistic = this.tracks;
    try {
      await this.operations.track(this.mpv.run(player => player.selectTrack(property, choice)));
    } catch (reason) {
      if (this.tracks !== optimistic || this.owner !== 'episode') return;
      this.tracks = previous;
      this.error = `The track could not be changed: ${errorMessage(reason)}`;
    }
  }

  suspend() {
    this.stream.suspend();
    this.seeks.invalidate();
    this.seekTarget = null;
  }

  dispose() {
    this.mpv.dispose();
    this.stream.dispose();
    this.seeks.invalidate();
  }
}
