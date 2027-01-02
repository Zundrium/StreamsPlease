import type { TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';
import { RoomPlayback } from '$lib/app/playback/room-playback.svelte';
import type { RoomSession } from '$lib/room/session.svelte';
import { TrailerSession } from '$lib/app/playback/trailer-session.svelte';
import { VideoLayout } from '$lib/app/playback/video-layout.svelte';
import { SINTEL_MAGNET, torrentHandlers } from '$lib/backend/preview/torrent';

export const STREAM_URL = torrentHandlers.stream_url({ id: 7, fileId: 0 });

class PlaybackFixture {
  readonly loads: string[] = [];
  reconnects = 0;
  status = (): unknown => torrentHandlers.torrent_status({ id: 7, fileId: 0 });
  readonly url = Promise.withResolvers<string>();
  readonly engine: EpisodeEngine = new EpisodeEngine({
    solo: () => true,
    language: () => 'en',
    preferHdr: () => true,
    hdrFormats: async () => [],
    margins: () => null,
    startPaused: () => false,
    onClear: () => undefined,
    trailerActive: () => this.trailers.openPlayer,
    trailerEvent: event => this.trailers.event(event),
    trailerProperty: event => this.trailers.property(event)
  });
  readonly layout = new VideoLayout(this.engine, {
    playerVisible: () => false, trailerVisible: () => false,
    closeTrailer: () => undefined, revealControls: () => undefined
  });
  readonly trailers = new TrailerSession(this.engine, this.layout, {
    view: () => 'search', pause: () => this.engine.setPaused(true)
  });

  constructor() {
    const { mpv } = this.engine;
    mpv.ensure = async () => undefined;
    Object.defineProperty(mpv, 'ready', { value: true });
    mpv.commands.loadFile = async path => void this.loads.push(path);
    mpv.commands.setMargins = async () => undefined;
    mpv.commands.setFlag = async () => undefined;
    mpv.commands.setNumber = async () => undefined;
    mpv.commands.stop = async () => undefined;
    this.layout.scheduleSync = () => undefined;
  }

  invoke = async (command: string) => {
    switch (command) {
      case 'runtime_info': return { mpvAvailable: true, trailerAvailable: true };
      case 'add_magnet': return torrentHandlers.add_magnet({ magnet: SINTEL_MAGNET });
      case 'torrent_status': return this.status();
      case 'stream_url': return this.url.promise;
      case 'release_torrent': return;
      case 'reconnect_torrent': return void this.reconnects++;
      default: throw new Error(`Unexpected playback command ${command}`);
    }
  };

  async pausedEpisode() {
    const { mpv, torrents, operations } = this.engine;
    this.url.resolve(STREAM_URL);
    mpv.commands.readPath = async () => STREAM_URL;
    mpv.commands.readPausedForCache = async () => false;
    mpv.commands.readTimePosition = async () => 23;
    await torrents.start(SINTEL_MAGNET);
    await settle();
    await operations.settled();
    this.engine.playback = { ...this.engine.playback, paused: true, time: 23, duration: 120 };
  }

  path(data: string) {
    this.trailers.property({ event: 'property-change', name: 'path', data, id: 1 });
  }

  ready(entry: number, path: string) {
    this.trailers.event({ event: 'start-file', playlist_entry_id: entry });
    this.path(path);
    this.trailers.event({ event: 'file-loaded' });
    this.trailers.event({ event: 'playback-restart' });
  }

  stopped(entry: number) {
    this.trailers.event({
      event: 'end-file', reason: 'stop', playlist_entry_id: entry,
      error: 0, playlist_insert_id: 0, playlist_insert_num_entries: 0
    });
  }

  dispose() {
    this.trailers.controller.dispose();
    this.layout.dispose();
    this.engine.dispose();
  }
}

export function playback(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let fixture!: PlaybackFixture;
  const desktop = { __TAURI_INTERNALS__: { invoke: (command: string) => fixture.invoke(command) } };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: desktop });
  const stop = $effect.root(() => { fixture = new PlaybackFixture(); });
  t.after(() => {
    stop();
    fixture.dispose();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return fixture;
}

export function sharedPlayback(t: TestContext, room: RoomSession) {
  const player = playback(t);
  let sharing!: RoomPlayback;
  const stop = $effect.root(() => {
    sharing = new RoomPlayback(room, player.engine, () => true, () => true);
  });
  t.after(stop);
  return { player, sharing };
}
