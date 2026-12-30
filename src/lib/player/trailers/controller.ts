import type { MpvEvent } from 'tauri-plugin-libmpv-api';
import { Generation } from '$lib/async/generation';
import { SerialQueue } from '$lib/async/serial-queue';
import { errorMessage } from '$lib/shared/errors';
import type { TrailerPlaybackRequest } from '$lib/player/trailers/request';
import { MAX_TRAILER_STREAM_RETRIES, TrailerMedia } from '$lib/player/trailers/media';
import {
  canControl, initialTrailerState, trailerProperty, type Sound,
  type TrailerPlaybackState, type TrailerPlayerDriver, type TrailerPropertyName
} from '$lib/player/trailers/playback';

type PendingTrailerStart = Sound & { request: TrailerPlaybackRequest; version: number };
const START_TIMEOUT_MS = 30_000;

export class TrailerPlayerController<TContext> {
  private state: TrailerPlaybackState | null = null;
  private session: TrailerMedia<TContext> | null = null;
  private readonly queue = new SerialQueue();
  private readonly cancellation = new Generation();
  private pendingStart: PendingTrailerStart | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly driver: TrailerPlayerDriver<TContext>;
  private readonly onStateChange: (state: TrailerPlaybackState | null) => void;
  private readonly onError: (message: string) => void;
  private readonly now: () => number;

  constructor(
    driver: TrailerPlayerDriver<TContext>,
    onStateChange: (state: TrailerPlaybackState | null) => void,
    onError: (message: string) => void,
    now: () => number = Date.now
  ) {
    this.driver = driver;
    this.onStateChange = onStateChange;
    this.onError = onError;
    this.now = now;
  }

  get active(): boolean {
    return this.state !== null;
  }

  start(request: TrailerPlaybackRequest, volume: number, muted: boolean): Promise<void> {
    const start = { request, volume, muted, version: this.cancellation.current };
    return this.queue.run(() => this.startOrReplace(start));
  }

  private async startOrReplace(start: PendingTrailerStart) {
    const { state, session } = this;
    if (!this.cancellation.isCurrent(start.version) || state?.status === 'closing') return;
    if (session && state && !session.aborted && state.status !== 'error') {
      if (state.url === start.request.url) return this.resume(session, state);
      if (state.status === 'searching') {
        this.pendingStart = start;
        return;
      }
      this.pendingStart = null;
      return this.load(session, start.request, state, start.version);
    }
    if (session && !await this.teardown(session, 'The trailer player could not recover')) return;
    if (this.cancellation.isCurrent(start.version)) await this.open(start);
  }

  private async resume(session: TrailerMedia<TContext>, state: TrailerPlaybackState) {
    session.autoplay = true;
    if (!canControl(state) || !state.paused) return;
    this.update({ paused: false });
    try {
      await this.driver.setPaused(false);
    } catch (reason) {
      await this.rejectLoad(session, reason);
    }
  }

  private async open(start: PendingTrailerStart) {
    this.pendingStart = null;
    const initial = initialTrailerState(start.request, start);
    try {
      this.session = new TrailerMedia(this.driver.open(start.request), start.request);
    } catch (reason) {
      this.setState({ ...initial, status: 'error', paused: true, error: errorMessage(reason) });
      return;
    }
    this.setState(initial);
    await this.prepare(this.session, start.version, initial);
  }

  private async prepare(session: TrailerMedia<TContext>, version: number, initial: TrailerPlaybackState) {
    const cancelled = () => !this.isCurrent(session, version);
    try {
      await this.driver.prepare(session.context, session.request, initial, cancelled);
      if (!cancelled()) await this.load(session, session.request, initial, version);
    } catch (reason) {
      if (!cancelled()) await this.rejectLoad(session, reason);
    }
  }

  private async load(
    session: TrailerMedia<TContext>, request: TrailerPlaybackRequest, sound: Sound, version: number, retry = false
  ) {
    const replacing = session.replaced;
    const initial = initialTrailerState(request, sound);
    session.begin(request, retry);
    this.setState(initial);
    this.armStartTimeout(session);
    const cancelled = () => !this.isCurrent(session, version);
    try {
      await this.driver.load(request, initial, cancelled, replacing);
    } catch (reason) {
      if (!cancelled()) await this.rejectLoad(session, reason);
    }
  }

  close(): Promise<void> {
    this.cancellation.next();
    this.pendingStart = null;
    if (this.state) this.update({ status: 'closing', paused: true, error: '' });
    return this.queue.run(async () => {
      if (this.session && !await this.teardown(this.session, 'The trailer could not be closed safely')) return;
      this.clearStartTimeout();
      this.setState(null);
    });
  }

  private async teardown(session: TrailerMedia<TContext>, failure: string) {
    this.clearStartTimeout();
    try {
      await this.driver.teardown(session.context, session.replaced);
      if (this.session === session) this.session = null;
      return true;
    } catch (reason) {
      const message = errorMessage(reason);
      this.onError(message);
      this.fail(`${failure}: ${message}`);
      return false;
    }
  }

  pause(): Promise<void> {
    const session = this.session;
    if (!session || !this.state || this.state.status === 'closing') return Promise.resolve();
    session.autoplay = false;
    this.update({ paused: true });
    return this.runControl(session, () => this.driver.setPaused(true));
  }

  togglePlayback(): Promise<void> {
    const session = this.session;
    const state = this.state;
    if (!session || !state || !canControl(state)) return Promise.resolve();
    const paused = !state.paused;
    session.autoplay = !paused;
    this.update({ paused });
    return this.runControl(session, async () => {
      if (!paused && state.duration > 0 && state.time >= state.duration - 0.25) {
        await this.driver.seek(0);
        if (session === this.session) this.update({ time: 0 });
      }
      await this.driver.setPaused(paused);
    });
  }

  seek(time: number): Promise<void> {
    const session = this.session;
    const state = this.state;
    if (!session || !state || !canControl(state) || state.duration <= 0) {
      return Promise.resolve();
    }

    const target = Math.max(0, Math.min(state.duration, time));
    session.userSeeked = true;
    this.update({ time: target });
    return this.runControl(session, () => this.driver.seek(target));
  }

  changeVolume(volume: number): Promise<void> {
    const session = this.session;
    const state = this.state;
    if (!session || !state || state.status === 'closing') return Promise.resolve();

    const nextVolume = Math.max(0, Math.min(100, volume));
    this.update({ volume: nextVolume, muted: false });
    return this.runControl(session, async () => {
      await this.driver.setMuted(false);
      await this.driver.setVolume(nextVolume);
    });
  }

  toggleMute(): Promise<void> {
    const session = this.session;
    const state = this.state;
    if (!session || !state || state.status === 'closing') return Promise.resolve();

    const muted = !state.muted;
    this.update({ muted });
    return this.runControl(session, () => this.driver.setMuted(muted));
  }

  handleProperty(name: TrailerPropertyName, data: unknown): void {
    const { state, session } = this;
    if (!session || !state || state.status === 'closing' || state.status === 'error') return;
    const change = trailerProperty(state, name, data);
    if (!change) return;
    this.update(change);
    if (change.time === undefined) return;
    session.observedTime = change.time;
    this.detectFailedStream(session);
  }

  handleEvent(event: MpvEvent): void {
    const { state, session } = this;
    if (!session || !state || state.status === 'closing' || state.status === 'error') return;
    switch (session.observe(event, state.status === 'searching')) {
      case 'started': return this.update({ time: 0, duration: 0, error: '' });
      case 'loaded': return this.autoplay(session);
      case 'ready': return this.markReady(session);
      case 'failed': return this.searchFailed(session);
      case 'ended':
        this.clearStartTimeout();
        this.update({ status: 'ready', paused: true, time: state.duration || state.time });
    }
  }

  private autoplay(session: TrailerMedia<TContext>) {
    if (!session.autoplay) return;
    this.update({ paused: false });
    void this.runControl(session, () => this.driver.setPaused(false));
  }

  private markReady(session: TrailerMedia<TContext>) {
    this.clearStartTimeout();
    session.readyAt = this.now();
    this.update({ status: 'ready', paused: !session.autoplay, time: 0, error: '' });
    if (this.queuePendingStart(session)) return;
    this.detectFailedStream(session);
    if (!session.autoplay) void this.runControl(session, () => this.driver.setPaused(true));
  }

  private searchFailed(session: TrailerMedia<TContext>) {
    this.clearStartTimeout();
    if (this.queuePendingStart(session)) return;
    this.failAndAbort(session, 'This trailer could not be opened. YouTube may have changed its playback requirements.');
  }

  private detectFailedStream(session: TrailerMedia<TContext>) {
    const state = this.state;
    if (!state || !canControl(state) || !session.endedEarly(state.duration, this.now())) return;
    session.userSeeked = true;
    if (session.streamRetries >= MAX_TRAILER_STREAM_RETRIES) {
      return this.failAndAbort(session, 'YouTube refused the trailer stream. Try again in a moment.');
    }
    const mediaVersion = session.version;
    const version = this.cancellation.current;
    void this.queue.run(async () => {
      if (!this.state || !canControl(this.state) || !this.isCurrent(session, version)) return;
      if (session.version === mediaVersion) await this.load(session, session.request, this.state, version, true);
    });
  }

  private queuePendingStart(session: TrailerMedia<TContext>): boolean {
    const pending = this.pendingStart;
    if (!pending || !this.isCurrent(session, pending.version)) return false;
    void this.queue.run(async () => {
      if (this.pendingStart !== pending) return;
      this.pendingStart = null;
      const state = this.state;
      if (!state || !this.isCurrent(session, pending.version) || state.status === 'closing') return;
      if (state.status === 'error' || session.aborted) {
        void this.start(pending.request, pending.volume, pending.muted);
      } else await this.load(session, pending.request, state, pending.version);
    });
    return true;
  }

  private runControl(session: TrailerMedia<TContext>, task: () => Promise<void>): Promise<void> {
    const mediaVersion = session.version;
    return this.queue.run(async () => {
      if (this.session !== session || session.version !== mediaVersion || this.state?.status === 'closing') return;
      try {
        await task();
      } catch (reason) {
        if (this.session === session) this.failAndAbort(session, errorMessage(reason));
      }
    });
  }

  private armStartTimeout(session: TrailerMedia<TContext>) {
    this.clearStartTimeout();
    const mediaVersion = session.version;
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (this.session !== session || session.version !== mediaVersion || this.state?.status !== 'searching') return;
      if (this.queuePendingStart(session)) return;
      this.failAndAbort(session, 'The trailer search timed out before playback could start.');
    }, START_TIMEOUT_MS);
  }

  private clearStartTimeout() {
    if (this.startTimer !== null) clearTimeout(this.startTimer);
    this.startTimer = null;
  }

  private failAndAbort(session: TrailerMedia<TContext>, message: string) {
    this.fail(message);
    const version = session.version;
    void this.queue.run(async () => {
      if (version !== session.version) return;
      await this.abort(session, message);
      const pending = this.pendingStart;
      if (!pending || !this.isCurrent(session, pending.version)) return;
      this.pendingStart = null;
      void this.start(pending.request, pending.volume, pending.muted);
    });
  }

  private async rejectLoad(session: TrailerMedia<TContext>, reason: unknown) {
    const message = errorMessage(reason);
    this.fail(message);
    await this.abort(session, message);
  }

  private async abort(session: TrailerMedia<TContext>, message: string) {
    if (this.session !== session || session.aborted) return;
    try {
      await this.driver.abort(session.context, session.replaced);
      session.aborted = true;
    } catch (reason) {
      if (this.session !== session) return;
      const abortMessage = errorMessage(reason);
      this.onError(abortMessage);
      this.fail(`${message} The native player could not be stopped safely: ${abortMessage}`);
    }
  }

  private isCurrent(session: TrailerMedia<TContext>, version: number) {
    return this.session === session && this.cancellation.isCurrent(version);
  }

  private update(patch: Partial<TrailerPlaybackState>) {
    if (this.state) this.setState({ ...this.state, ...patch });
  }

  private fail(message: string) {
    this.clearStartTimeout();
    this.update({ status: 'error', error: message, paused: true });
  }

  private setState(state: TrailerPlaybackState | null) {
    this.state = state;
    this.onStateChange(state);
  }

  dispose() {
    this.cancellation.next();
    this.pendingStart = null;
    this.clearStartTimeout();
    this.session = null;
    this.state = null;
  }
}
