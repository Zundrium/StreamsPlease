import { untrack } from 'svelte';
import { isDesktop, isTauri } from '$lib/backend/invoke';
import { ControlVisibility, type ControlState } from '$lib/player/controls/auto-hide';
import { isPointerAtEdge } from '$lib/player/controls/viewport';
import { nextPlaybackSpeed, percentToTime } from '$lib/player/playback-state';
import type { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';
import type { RoomPlayback } from '$lib/app/playback/room-playback.svelte';
import type { TrailerSession } from '$lib/app/playback/trailer-session.svelte';

export const OPEN_SELECT = '[data-slot="select-trigger"][data-state="open"]';

export class PlayerControls {
  private readonly engine: EpisodeEngine;
  private readonly sharing: RoomPlayback;
  private readonly trailers: TrailerSession;
  private readonly playerVisible: () => boolean;
  state = $state<ControlState>('initial');
  readonly visible = $derived.by(() => this.state !== 'hidden' ||
    (!isDesktop() && this.engine.playback.paused && !this.trailers.openPlayer));
  private readonly visibility = new ControlVisibility(
    state => (this.state = state),
    () => Boolean(this.trailers.state || (this.playerVisible() && this.engine.current &&
      this.engine.frameShown && !this.sharing.preparing))
  );

  constructor(engine: EpisodeEngine, sharing: RoomPlayback, trailers: TrailerSession, playerVisible: () => boolean) {
    this.engine = engine;
    this.sharing = sharing;
    this.trailers = trailers;
    this.playerVisible = playerVisible;
    $effect(() => this.updateVisibility());
    $effect(() => {
      if (!playerVisible() && engine.current && !trailers.state) void this.pauseEpisode();
    });
  }

  private updateVisibility() {
    const open = this.trailers.openPlayer || (this.playerVisible() && this.engine.current !== null);
    this.engine.frameShown;
    this.sharing.preparing;
    untrack(() => open ? this.visibility.reveal('initial') : this.visibility.reset());
  }

  reveal = () => this.visibility.reveal();

  hide = () => this.visibility.hide();

  conceal = (event: PointerEvent) => {
    const surface = event.currentTarget;
    if (event.pointerType === 'touch' || event.buttons !== 0) return;
    if (surface instanceof Element && surface.querySelector(`${OPEN_SELECT}, [data-volume-trigger][aria-expanded="true"]`)) return;
    this.visibility.hide();
  };

  pointer = (event: PointerEvent) => {
    const surface = event.currentTarget;
    if (event.pointerType === 'mouse' && surface instanceof Element &&
      isPointerAtEdge(surface.getBoundingClientRect(), event.clientX, event.clientY)) {
      this.conceal(event);
    } else this.reveal();
  };

  press = (event: MouseEvent) => {
    if (event instanceof PointerEvent && event.pointerType === 'touch') this.reveal();
    else void this.toggle();
  };

  toggle = async () => {
    if (this.trailers.state) {
      await this.trailers.controller.togglePlayback();
      this.reveal();
      return;
    }
    if (!this.engine.current) return;
    const { controlled, room } = this.sharing;
    if (!controlled) await this.engine.setPaused(!this.engine.playback.paused);
    else if (room.wantsPlay) room.pause();
    else room.play();
  };

  async pauseEpisode() {
    if (this.sharing.host) this.sharing.room.pause();
    if (!this.engine.current || this.engine.playback.paused) return;
    this.engine.playback = { ...this.engine.playback, paused: true };
    await this.engine.setPaused(true).catch(() => undefined);
  }

  requestSeek = (time: number) => {
    if (this.sharing.guest) return;
    if (this.sharing.host) this.sharing.room.seek(time);
    else this.engine.scheduleSeek(time);
  };

  private get seekOrigin() {
    const { host, room } = this.sharing;
    if (host && room.roomState && !room.roomState.playing) return room.roomState.position;
    return this.engine.seeks.pendingTarget ?? this.engine.seekTarget ?? this.engine.playback.time;
  }

  seekRelative = (seconds: number) => {
    if (this.trailers.state) return this.trailers.controller.seek(this.trailers.state.time + seconds);
    if (this.engine.current) this.requestSeek(this.seekOrigin + seconds);
  };

  seekAbsolute = (percent: number) => {
    const trailer = this.trailers.state;
    if (trailer) {
      if (trailer.duration) return this.trailers.controller.seek(percentToTime(percent, trailer.duration));
    } else if (this.engine.current) this.requestSeek(percentToTime(percent, this.engine.playback.duration));
  };

  changeVolume = async (volume: number) => {
    if (this.trailers.state) return this.trailers.controller.changeVolume(volume);
    this.engine.playback = { ...this.engine.playback, volume, muted: false };
    if (!isTauri()) return;
    await this.engine.mpv.run(player => player.setFlag('mute', false));
    await this.engine.mpv.run(player => player.setNumber('volume', volume));
  };

  toggleMute = async () => {
    if (this.trailers.state) return this.trailers.controller.toggleMute();
    const muted = !this.engine.playback.muted;
    this.engine.playback = { ...this.engine.playback, muted };
    if (isTauri()) await this.engine.mpv.run(player => player.setFlag('mute', muted));
  };

  cycleSpeed = async () => {
    if (this.sharing.guest) return;
    const speed = nextPlaybackSpeed(this.sharing.speed);
    if (this.sharing.host) this.sharing.room.setSpeed(speed);
    else await this.engine.setSpeed(speed);
  };

  dispose() {
    this.visibility.cancel();
  }
}
