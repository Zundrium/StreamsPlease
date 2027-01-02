import { setImmediate as settle } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { flushSync } from 'svelte';
import { PlaybackProgress } from '$lib/app/episodes/progress.svelte';
import { EpisodeSession } from '$lib/app/episodes/session.svelte';
import type { ShowDetails } from '$lib/catalog/types';
import { LibraryStore } from '$lib/library/store.svelte';
import type { LibraryEntry } from '$lib/library/types';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { RatingSeries } from '$lib/ratings/model';

class Engine {
  phase = $state('idle');
  playback = $state.raw({ time: 0, duration: 0, paused: false });
  readonly live = false;
  readonly current = null;
  readonly chapters = [];
  readonly torrents = { stop: async () => undefined };
  readonly start = async () => true;

  get time() {
    return this.playback.time;
  }
}

class TrackingFixture {
  readonly engine = new Engine();
  readonly saves: LibraryEntry[][] = [];
  readonly offers: RatingSeries[] = [];
  readonly library: LibraryStore;
  readonly episodes: EpisodeSession;
  readonly progress: PlaybackProgress;
  readonly preferences = { enabled: ['titles'], quality: '1080' };
  readonly releases = { loadShow: async (): Promise<ShowDetails> => { throw new Error('offline'); } };
  readonly sharing = { solo: true };
  readonly trailers = { state: null };
  readonly room = { role: 'solo' };
  readonly profile = { sync: { sync: async () => undefined } };
  readonly together = { series: { record: () => undefined } };
  readonly ratings = { ready: true, prompt: true, offer: (series?: RatingSeries) => void (series && this.offers.push(series)) };
  view = 'player';
  playerVisible = false;
  navigate = async () => undefined;

  constructor(entries: LibraryEntry[]) {
    this.library = new LibraryStore({ load: () => entries, save: saved => Boolean(this.saves.push(saved)) });
    this.episodes = new EpisodeSession(this as unknown as ConstructorParameters<typeof EpisodeSession>[0]);
    this.progress = new PlaybackProgress(this as unknown as ConstructorParameters<typeof PlaybackProgress>[0]);
  }

  async play(episode: EpisodePlaybackRequest) {
    await this.episodes.start(episode, 0);
    this.engine.phase = 'ready';
    await settle();
  }

  at(time: number, duration = 1000) {
    this.engine.playback = { time, duration, paused: false };
    flushSync();
  }
}

export function tracking(t: TestContext, entries: LibraryEntry[] = []) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  let fixture!: TrackingFixture;
  const stop = $effect.root(() => { fixture = new TrackingFixture(entries); });
  t.after(() => {
    stop();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return fixture;
}
