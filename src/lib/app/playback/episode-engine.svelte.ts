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
import { hdrFormat, hdrLabel, hdrTransfer, type HdrFormat } from '$lib/player/hdr';
import { MpvClient } from '$lib/player/mpv/client';
import { MPV_WINDOW_LABEL, OBSERVED_PROPERTIES, mpvInitialOptions, type ObservedProperty } from '$lib/player/mpv/options';
import { normalizeTracks, selectedTracks, type MpvTrack } from '$lib/player/mpv/tracks';
import { applyPlaybackProperty, reconcileSeekTarget, signalsPlaybackProgress } from '$lib/player/playback-state';
import { BufferMonitor, bufferSample, type BufferWarning } from '$lib/player/streaming/buffer';
import { sameStats, START_BYTES, StreamLifecycle } from '$lib/player/streaming/lifecycle';
import { openEpisodeStream } from '$lib/player/streaming/open-episode';
import { StallDetector } from '$lib/player/streaming/stall';
import type { EpisodePlaybackRequest, Phase, PlaybackState } from '$lib/player/types';
import { localNow } from '$lib/room/clock';
import type { SubtitleLanguage } from '$lib/settings/types';
import { errorMessage } from '$lib/shared/errors';
import { TorrentSession } from '$lib/torrent/session';
import { releaseName } from '$lib/torrent/media';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';

export type PropertyEvent = MpvEventFromProperties<ObservedProperty>;
type MediaOwner = 'episode' | 'trailer' | 'transition';
type PreviewModule = typeof import('$lib/backend/preview/playback');
type EngineBindings = {
  solo: () => boolean;
  language: () => SubtitleLanguage;
  preferHdr: () => boolean;
  hdrFormats: () => Promise<readonly HdrFormat[]>;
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
  private pendingFormat?: HdrFormat;
  private hdrRelease = false;
  private androidFormats: readonly HdrFormat[] = [];
  private directHdr = $state(false);
  private inputGamma = $state('');
  private targetGamma = $state('');
  readonly dynamicRange = $derived(hdrLabel(this.inputGamma, this.targetGamma, this.directHdr));
  private startTime = 0;
  private openUrl = '';
  private previewStarved: PreviewModule['previewStarved'] = () => false;
  owner: MediaOwner = 'episode';
  runtime = $state<RuntimeInfo | null>(null);
  phase = $state<Phase>('idle');
  lookupAttempt = $state(0);
  error = $state('');
  frameShown = $state(false);
  current = $state<CurrentTorrent | null>(null);
  stats = $state.raw<TorrentStats | null>(null);
  buffer = $state.raw<BufferWarning | null>(null);
  private monitor = new BufferMonitor();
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
  readonly mobile = isAndroid() ? androidPlayer(action => callBackend('mobile_player', { action }), () => this.directHdr) : null;
  readonly mpv = new MpvClient(this.mobile?.api ?? libmpv, {
    windowLabel: MPV_WINDOW_LABEL,
    observedProperties: OBSERVED_PROPERTIES,
    enabled: isTauri,
    initialOptions: () => mpvInitialOptions(this.bindings.language(), this.bindings.preferHdr()),
    initialMargins: () => this.owner === 'transition' ? HIDDEN_VIDEO_MARGINS : this.bindings.margins(),
    onProperty: event => this.onProperty(event),
    onEvent: event => this.onEvent(event),
    loadTimeoutMs: 8_000
  });

  private readonly waitForData = () => this.frameShown ? !this.stream.stats?.finished : this.bindings.solo();

  readonly stream = new StreamLifecycle({
    minStartBytes: START_BYTES,
    waitForData: this.waitForData,
    onWait: () => void this.followStream(),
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
    addMagnet: (magnet, episode, requestId) => {
      this.lookupAttempt++;
      return callBackend('add_magnet', { magnet, episode, requestId });
    },
    cancelMagnet: requestId => callBackend('cancel_magnet', { requestId }),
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
    const stall = new StallDetector();
    return startPolling(async isActive => {
      const stats = await callBackend('torrent_status', { id, fileId }).catch(() => null);
      if (!isActive() || this.torrents.current?.id !== id) return false;
      if (!stats) return;
      this.publish(stats);
      if (stats.state === 'error' && stats.error) this.fail(`Torrent-engine: ${stats.error}`);
      if (stall.shouldReconnect(stats, this.phase === 'buffering')) this.reconnect(id);
    }, () => this.statusInterval);
  }

  private reconnect(id: number) {
    void callBackend('reconnect_torrent', { id }).catch(() => undefined);
  }

  private get statusInterval() {
    const starting = isTauri() && this.owner === 'episode' && this.stream.awaitingFirstAttempt &&
      Date.now() - this.stream.bufferingStartedAt < START_STATUS_WINDOW_MS;
    return starting ? START_STATUS_INTERVAL_MS : TORRENT_STATUS_INTERVAL_MS;
  }

  private publish(stats: TorrentStats) {
    this.stream.updateStats(stats);
    if (this.phase === 'buffering' || !sameStats(this.stats, stats)) this.stats = stats;
    const sample = bufferSample(stats, this.current, this.playback, this.time, this.phase === 'buffering');
    this.buffer = this.live && this.ownsPlayer ? this.monitor.update(sample) : null;
  }

  private maybeOpen(torrent: CurrentTorrent | null, stats: TorrentStats | null) {
    if (this.owner !== 'episode' || this.bindings.trailerActive() || !torrent || !stats) return;
    const attempt = this.stream.claimAttempt();
    if (attempt === null) return;
    if (isTauri()) void this.open(torrent, attempt);
    else void this.preview(torrent, attempt);
  }

  private previewClock() {
    if (isTauri() || !this.current || this.playback.paused || !this.playback.duration) return;
    const timer = window.setInterval(() => {
      const { time, duration } = this.playback;
      const buffering = this.phase === 'buffering';
      const starved = this.previewStarved(this.stats, this.current, time, buffering);
      if (starved !== buffering) this.stream.cacheStateChanged(starved, true);
      if (starved) return;
      const next = Math.min(duration, time + 0.25);
      this.playback = { ...this.playback, time: next, paused: next >= duration };
      this.sampledAt = localNow();
    }, 250);
    return () => window.clearInterval(timer);
  }

  private onProperty(event: PropertyEvent) {
    if (event.name === 'video-params/gamma') return this.videoInput(event.data ?? '');
    if (event.name === 'video-target-params/gamma') return void (this.targetGamma = event.data ?? '');
    if (this.owner === 'trailer') return this.bindings.trailerProperty(event);
    if (this.owner !== 'episode') return;
    if (event.name === 'chapter-list') this.chapters = this.current ? normalizeChapters(event.data) : [];
    else if (event.name === 'track-list') this.tracks = normalizeTracks(event.data);
    else if (event.name === 'paused-for-cache') {
      const progress = this.playback.duration > 0 || this.playback.time > 0;
      this.stream.cacheStateChanged(Boolean(event.data), progress && !this.waitForVideo);
    } else this.updatePlayback(event);
  }

  private get waitForVideo() {
    const checkingInput = this.androidFormats.length > 0 && !this.pendingFormat && !this.inputGamma;
    return (this.hdrRelease || this.directHdr || checkingInput) && !this.frameShown;
  }

  private videoInput(gamma: string) {
    this.inputGamma = gamma;
    const format = hdrTransfer(gamma);
    if (!format || this.pendingFormat || !this.androidFormats.includes(format)) return;
    if (this.owner !== 'episode' || this.phase !== 'buffering' || this.frameShown || !this.bindings.preferHdr()) return;
    const torrent = this.stream.torrent;
    if (!torrent) return;
    this.pendingFormat = format;
    void this.retry(torrent);
  }

  private updatePlayback(event: PropertyEvent) {
    this.playback = applyPlaybackProperty(this.playback, event.name, event.data);
    if (event.name === 'time-pos') {
      this.sampledAt = localNow();
      if (this.seeks.pendingTarget === null) this.seekTarget = reconcileSeekTarget(this.seekTarget, this.playback.time);
    }
    if (!this.waitForVideo && signalsPlaybackProgress(event.name, event.data)) this.stream.progressObserved();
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
    if (event.event === 'end-file' && event.reason === 'error') this.fileFailed();
  }

  private fileFailed() {
    if (this.directHdr && !this.frameShown) this.androidFormats = [];
    this.stream.fail('mpv could not open the local torrent stream yet.');
  }

  private open(torrent: CurrentTorrent, attempt: number): Promise<void> {
    const opening = this.openAttempt(torrent, attempt);
    return this.operations.track(opening).catch(reason => this.stream.fail(errorMessage(reason), attempt));
  }

  private async openAttempt(torrent: CurrentTorrent, attempt: number) {
    if (this.mobile) await this.configureAndroid(() => this.stream.isCurrent(attempt));
    await openEpisodeStream(torrent, this.streamOptions(attempt));
  }

  readonly streamUrl = async ({ id, fileId }: CurrentTorrent) =>
    this.openUrl = await callBackend('stream_url', { id, fileId });

  // A VPN switch moves the local stream, and mpv would keep waiting on the old address.
  private async followStream() {
    const { torrent } = this.stream;
    if (!torrent || !this.openUrl || !this.frameShown || this.owner !== 'episode') return;
    const { id, fileId } = torrent;
    const url = await callBackend('stream_url', { id, fileId }).catch(() => this.openUrl);
    if (url === this.openUrl || this.stream.torrent !== torrent) return;
    if (this.owner === 'episode' && this.phase === 'buffering') await this.retry(torrent);
  }

  private streamOptions(attempt: number) {
    return {
      mpv: this.mpv,
      waitForVideo: this.waitForVideo, waitForData: this.waitForData,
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
    this.inputGamma = '';
    this.targetGamma = '';
    this.current = null;
    this.stats = null;
    this.buffer = null;
    this.monitor = new BufferMonitor();
    this.tracks = [];
    this.chapters = [];
    this.seekTarget = null;
    this.startTime = 0;
  }

  private async begin(torrent: CurrentTorrent, isCurrent: () => boolean) {
    if (this.mobile) await this.prepareAndroid(torrent, isCurrent);
    if (!isCurrent()) return;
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
  }

  private async prepareAndroid(torrent: CurrentTorrent, isCurrent: () => boolean) {
    const format = this.pendingFormat ?? hdrFormat(torrent.video.name) ?? hdrFormat(torrent.details.name ?? '');
    const formats = await this.bindings.hdrFormats();
    if (!isCurrent()) return;
    this.androidFormats = formats;
    this.pendingFormat = format;
    await this.configureAndroid(isCurrent);
  }

  private async configureAndroid(isCurrent: () => boolean) {
    const direct = !!this.pendingFormat && this.androidFormats.includes(this.pendingFormat) && this.bindings.preferHdr();
    if (!isCurrent() || direct === this.directHdr) return;
    this.directHdr = direct;
    if (!this.mpv.ready) return;
    const { volume, muted, speed } = this.playback;
    await this.mpv.destroy();
    if (!isCurrent()) return;
    await this.mpv.run(async player => {
      if (isCurrent()) await player.setNumber('volume', volume);
      if (isCurrent()) await player.setFlag('mute', muted);
      if (isCurrent()) await player.setNumber('speed', speed);
    });
  }

  private async preview(torrent: CurrentTorrent, attempt: number) {
    const { PREVIEW_DURATION, previewChapters, previewStarved, previewTracks } = await import('$lib/backend/preview/playback');
    if (!this.stream.isCurrent(attempt) || this.current !== torrent || this.owner !== 'episode') return;
    this.previewStarved = previewStarved;
    this.tracks = previewTracks();
    this.chapters = previewChapters(this.pendingEpisode);
    this.playback = { ...this.playback, duration: PREVIEW_DURATION, paused: this.bindings.startPaused() };
    this.stream.markReady();
  }

  fail(message: string): false {
    this.error = message;
    this.phase = 'error';
    return false;
  }

  async start(request: EpisodePlaybackRequest, startAt: number) {
    this.error = '';
    const magnet = request.magnet.trim();
    if (!magnet.startsWith('magnet:?')) return this.fail('Enter a valid magnet link.');
    if (isTauri() && this.runtime && !this.runtime.mpvAvailable) {
      return this.fail('The bundled libmpv runtime is missing. Reinstall StreamsPlease or run the libmpv setup step.');
    }
    this.connect(request, startAt);
    return this.torrents.start(magnet, request.episode || undefined, this.bindings.solo())
      .then(result => result.status === 'started')
      .catch(reason => this.fail(errorMessage(reason)));
  }

  private connect(request: EpisodePlaybackRequest, startAt: number) {
    this.lookupAttempt = 0;
    this.pendingStart = startAt;
    this.pendingEpisode = request.episode;
    this.pendingFormat = hdrFormat(releaseName(request));
    this.hdrRelease = !!request.hdr;
    this.phase = 'connecting';
    if (!this.mobile) void this.mpv.ensure().catch(() => undefined);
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
    void this.torrents.stop();
    this.mpv.dispose();
    this.stream.dispose();
    this.seeks.invalidate();
  }
}
