import type { MpvEvent } from 'tauri-plugin-libmpv-api';
import { TrailerPlayerController } from '$lib/player/trailers/controller';
import type { TrailerPlaybackState, TrailerPlayerDriver } from '$lib/player/trailers/playback';

export const REQUEST = { url: 'ytdl://ytsearch1:Frieren trailer English subtitles', title: 'Frieren · Trailer' };
export const OTHER = { url: 'ytdl://ytsearch1:Sample', title: 'Sample · Trailer' };

export class TrailerFixture {
  private now = 1_000_000;
  private entry = 0;
  private current: TrailerPlaybackState | null = null;
  readonly loads: string[] = [];
  readonly seeks: number[] = [];
  readonly pauses: boolean[] = [];
  readonly aborted: boolean[] = [];
  readonly closed: boolean[] = [];
  readonly errors: string[] = [];

  readonly driver: TrailerPlayerDriver<object> = {
    open: () => ({}),
    prepare: async () => undefined,
    load: async request => void this.loads.push(request.url),
    abort: async (_, replaced) => void this.aborted.push(replaced),
    teardown: async (_, replaced) => void this.closed.push(replaced),
    setPaused: async paused => void this.pauses.push(paused),
    seek: async time => void this.seeks.push(time),
    setVolume: async () => undefined,
    setMuted: async () => undefined
  };

  readonly controller = new TrailerPlayerController(
    this.driver,
    next => (this.current = next),
    message => this.errors.push(message),
    () => this.now
  );

  state() {
    return this.current;
  }

  advance(ms: number) {
    this.now += ms;
  }

  event(event: string, fields: Record<string, unknown> = {}) {
    this.controller.handleEvent({ event, ...fields } as MpvEvent);
  }

  start() {
    return this.controller.start(REQUEST, 80, false);
  }

  becomeReady() {
    if (this.entry > 0) this.event('end-file', { reason: 'stop', playlist_entry_id: this.entry });
    this.entry += 1;
    this.event('start-file', { playlist_entry_id: this.entry });
    this.controller.handleProperty('duration', 130);
    this.event('file-loaded');
    this.event('playback-restart');
  }
}
