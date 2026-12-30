import type { MpvEvent } from 'tauri-plugin-libmpv-api';
import type { TrailerPlaybackRequest } from '$lib/player/trailers/request';

export const MAX_TRAILER_STREAM_RETRIES = 2;
const STREAM_END_SLACK_SECONDS = 1;
const STREAM_FAILURE_LEAD_SECONDS = 5;

export function trailerStreamEndedEarly(
  time: number,
  duration: number,
  secondsSinceReady: number
): boolean {
  return (
    duration > STREAM_FAILURE_LEAD_SECONDS &&
    time >= duration - STREAM_END_SLACK_SECONDS &&
    time > secondsSinceReady + STREAM_FAILURE_LEAD_SECONDS
  );
}

type MediaChange = 'started' | 'loaded' | 'ready' | 'failed' | 'ended';

export class TrailerMedia<Context> {
  readonly context: Context;
  request: TrailerPlaybackRequest;
  version = 0;
  aborted = false;
  autoplay = true;
  readyAt = 0;
  observedTime = 0;
  userSeeked = false;
  streamRetries = 0;
  private loaded = false;
  private playlistEntry: number | null = null;
  private outgoingEntry: number | null = null;

  constructor(context: Context, request: TrailerPlaybackRequest) {
    this.context = context;
    this.request = request;
  }

  get replaced() {
    return this.version > 0;
  }

  begin(request: TrailerPlaybackRequest, retry: boolean) {
    this.version += 1;
    this.request = request;
    this.observedTime = 0;
    this.userSeeked = false;
    this.streamRetries = retry ? this.streamRetries + 1 : 0;
    this.outgoingEntry = this.playlistEntry;
    this.resetFile();
    this.aborted = false;
    this.autoplay = true;
  }

  private resetFile() {
    this.playlistEntry = null;
    this.loaded = false;
  }

  endedEarly(duration: number, now: number) {
    return !this.userSeeked && trailerStreamEndedEarly(this.observedTime, duration, (now - this.readyAt) / 1000);
  }

  observe(event: MpvEvent, searching: boolean): MediaChange | undefined {
    if (this.outgoingEntry !== null) {
      if (event.event === 'end-file' && event.playlist_entry_id === this.outgoingEntry) this.outgoingEntry = null;
      return;
    }
    if (event.event === 'end-file') return this.endFile(event, searching);
    if (!searching) return;
    if (event.event === 'start-file') {
      this.resetFile();
      this.playlistEntry = event.playlist_entry_id;
      return 'started';
    }
    if (this.playlistEntry !== null) return this.observeLoading(event);
  }

  private observeLoading(event: MpvEvent): MediaChange | undefined {
    if (event.event === 'file-loaded') {
      this.loaded = true;
      return 'loaded';
    }
    if (event.event === 'playback-restart' && this.loaded) return 'ready';
  }

  private endFile(event: Extract<MpvEvent, { event: 'end-file' }>, searching: boolean): MediaChange | undefined {
    if (this.playlistEntry === null || event.playlist_entry_id !== this.playlistEntry || event.reason === 'stop') return;
    this.resetFile();
    if (event.reason === 'redirect') return;
    return event.reason === 'error' || searching ? 'failed' : 'ended';
  }
}
