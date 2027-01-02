import { EpisodeSession } from '$lib/app/episodes/session.svelte';
import { PlaybackProgress } from '$lib/app/episodes/progress.svelte';
import { AppSession } from '$lib/app/session.svelte';
import { SINTEL_MAGNET } from '$lib/backend/preview/torrent';
import type { ProfileDevice } from '../library/profile-fixture.ts';

export class SwitchFixture {
  readonly calls: string[] = [];
  readonly library: ProfileDevice['library'];
  readonly engine = $state({
    phase: 'ready', time: 300, chapters: [], current: {}, live: false,
    playback: { time: 300, duration: 1_400, paused: false },
    torrents: { stop: async () => void this.calls.push('stop') }
  });
  readonly room = { role: 'host', automatic: true };
  readonly together = {
    series: { record: () => undefined },
    leave: async () => void this.calls.push('leave'),
    openRoom: async () => void this.calls.push('open')
  };
  readonly trailers = { state: null };
  readonly sharing = { solo: true };
  readonly ratings = { ready: false, offer: () => undefined };
  readonly profile = { sync: { sync: async () => undefined } };
  episodes!: EpisodeSession;
  progress!: PlaybackProgress;
  readonly dispose: () => void;

  constructor(device: ProfileDevice) {
    this.library = device.library;
    const app = this as unknown as AppSession;
    this.dispose = $effect.root(() => {
      this.episodes = new EpisodeSession(app);
      this.progress = new PlaybackProgress(app);
    });
    device.onSwitch = () => AppSession.prototype['leaveProfile'].call(app);
  }

  leaveRoom = () => AppSession.prototype['leaveRoom'].call(this as unknown as AppSession);

  play() {
    this.episodes.playing = {
      magnet: SINTEL_MAGNET, title: 'Show A', slug: 'show-a', episode: '02', quality: '1080', imageUrl: '', anilistId: 1
    };
  }
}
