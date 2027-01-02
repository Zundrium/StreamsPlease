import { setImmediate as settle } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { EpisodeSession } from '$lib/app/episodes/session.svelte';
import type { EpisodePlaybackRequest as Episode } from '$lib/player/types';
import type { HdrFormat } from '$lib/player/hdr';
import { playback } from './playback-fixture.svelte.ts';

export const standard = {
  magnet: 'magnet:?xt=urn:btih:' + 'b'.repeat(40), quality: '1080', releaseTitle: 'Example.1080p', seeders: 40
};
export const preferred: Episode = {
  title: 'Example', slug: 'imdb-tt1234567', imageUrl: '', episode: '01',
  magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), quality: '2160', releaseTitle: 'Example.HDR.2160p',
  seeders: 5, hdr: true, alternates: [standard]
};

class Fixture {
  readonly starts: { episode: Episode; startAt: number; paused: boolean }[] = [];
  readonly notices: string[] = [];
  readonly loads: Episode[] = [];
  readonly player: ReturnType<typeof playback>;
  readonly session: EpisodeSession;
  readonly preferences = {
    enabled: [], quality: '1080', preferHdr: true, hdrFormats: async (): Promise<HdrFormat[]> => ['hdr10']
  };
  readonly room = $state({
    role: 'solo', roomState: { media: preferred, stage: 'preparing' },
    load: (episode: Episode) => { this.loads.push(episode); return true; }
  });
  readonly sharing = $derived({ solo: this.room.role === 'solo', host: this.room.role === 'host' });
  view = $state('player');
  peers = 2;
  bytes = 100;
  received = 0;
  released = 0;

  constructor(t: TestContext) {
    this.player = playback(t);
    this.player.status = () => ({
      state: 'live', file_bytes: this.bytes, progress_bytes: this.bytes, finished: false,
      piece_count: 0, piece_ranges: [],
      live: { peers: this.peers, seen_peers: this.peers, connecting_peers: 0, fetched_bytes: this.received, download_speed: { mbps: 0 } }
    });
    const invoke = this.player.invoke;
    this.player.invoke = async name => {
      if (name === 'release_torrent') this.released++;
      return invoke(name);
    };
    this.session = new EpisodeSession(this.services());
    this.trackStarts();
  }

  private services() {
    const self = this;
    const noop = () => undefined;
    return {
      engine: this.player.engine, preferences: this.preferences, room: this.room, trailers: this.player.trailers,
      get sharing() { return self.sharing; }, get view() { return self.view; },
      navigate: async (view: string) => { this.view = view; },
      progress: { reset: noop, restart: noop, flush: noop, offerRating: noop },
      releases: { loadShow: async () => { throw new Error('offline'); } },
      together: { syncCurrentEpisode: noop, social: { notify: (message: string) => this.notices.push(message) } }
    } as unknown as ConstructorParameters<typeof EpisodeSession>[0];
  }

  private trackStarts() {
    const { engine } = this.player;
    const start = engine.start.bind(engine);
    engine.start = async (episode, startAt) => {
      this.starts.push({ episode, startAt, paused: this.session.startPaused });
      return start(episode, startAt);
    };
  }

  async open(request = preferred) {
    await this.session.start(request, 42, true);
    await settle();
  }
}

export function hdrSession(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000 });
  let fixture!: Fixture;
  const dispose = $effect.root(() => { fixture = new Fixture(t); });
  t.after(dispose);
  const advance = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  return { fixture, advance, dispose };
}
