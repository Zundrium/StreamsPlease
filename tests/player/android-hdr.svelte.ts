import { setImmediate as settle } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';
import { SINTEL_MAGNET, torrentHandlers } from '$lib/backend/preview/torrent';
import { VideoLayout } from '$lib/app/playback/video-layout.svelte';
import type { MobileAction } from '$lib/player/android/actions';
import type { HdrFormat } from '$lib/player/hdr';

class AndroidFixture {
  readonly actions: MobileAction[] = [];
  formats: HdrFormat[] = ['hdr10'];
  visible = $state(false);
  backdropReply: Promise<unknown> = Promise.resolve();
  private frames: (() => void)[] = [];
  readonly engine = new EpisodeEngine({
    solo: () => true,
    language: () => 'en', preferHdr: () => true, hdrFormats: async () => this.formats,
    margins: () => null, startPaused: () => true, onClear: () => undefined,
    trailerActive: () => false, trailerEvent: () => undefined, trailerProperty: () => undefined
  });
  readonly layout = new VideoLayout(this.engine, {
    playerVisible: () => this.visible, trailerVisible: () => false,
    closeTrailer: () => undefined, revealControls: () => undefined
  });

  requestFrame = (run: () => void) => this.frames.push(run);

  paint() {
    for (const run of this.frames.splice(0)) run();
  }

  backdrops() {
    return this.actions.flatMap(action => action.type === 'backdrop' ? action.value : []);
  }

  invoke(command: string, args: { action: MobileAction }) {
    switch (command) {
      case 'add_magnet': return torrentHandlers.add_magnet({ magnet: SINTEL_MAGNET });
      case 'torrent_status': return torrentHandlers.torrent_status({ id: 7, fileId: 0 });
      case 'stream_url': return torrentHandlers.stream_url({ id: 7, fileId: 0 });
      case 'release_torrent': return;
      case 'mobile_player': return this.control(args.action);
      default: throw new Error('Unexpected Android command ' + command);
    }
  }

  private control(action: MobileAction) {
    this.actions.push(action);
    if (action.type === 'path') return torrentHandlers.stream_url({ id: 7, fileId: 0 });
    if (action.type === 'position') return 42;
    if (action.type === 'buffering') return false;
    if (action.type === 'backdrop') return this.backdropReply;
    if (action.type === 'load') this.event('start-file');
  }

  event(event: string, reason?: string) {
    this.engine.mobile!.receive({ event, reason });
  }

  property(name: string, data: unknown) {
    this.engine.mobile!.receive({ event: 'property-change', name, data });
  }

  async open(releaseTitle = 'Film.2160p.HDR10') {
    const request = { title: 'Film', slug: 'test', episode: '01', imageUrl: '', quality: '2160', magnet: SINTEL_MAGNET };
    await this.engine.start({ ...request, releaseTitle }, 42);
    await settle();
  }

  modes() {
    return this.actions.filter(item => item.type === 'init').map(item => !!item.hdr);
  }
}

function replaceGlobal(t: TestContext, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

export function androidFixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  let fixture!: AndroidFixture;
  let dispose: () => void;
  t.after(() => {
    dispose();
    fixture.engine.dispose();
  });
  const invoke = async (command: string, args: { action: MobileAction }) => fixture.invoke(command, args);
  replaceGlobal(t, 'navigator', { userAgent: 'Android' });
  const requestAnimationFrame = (run: () => void) => fixture.requestFrame(run);
  replaceGlobal(t, 'window', { __TAURI_INTERNALS__: { invoke }, requestAnimationFrame, setTimeout, clearTimeout });
  dispose = $effect.root(() => { fixture = new AndroidFixture(); });
  return fixture;
}
