import { callBackend, isAndroid } from '$lib/backend/invoke';
import { END_OF_FILE_SECONDS } from '$lib/room/protocol';
import type { LocalPlayback, PlaybackPort } from '$lib/room/playback-plan';
import type { RoomSession } from '$lib/room/session.svelte';
import { bufferedSecondsAhead } from '$lib/torrent/media';
import type { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';

export function roomPort(engine: EpisodeEngine, load: PlaybackPort['load'], stop: PlaybackPort['stop']): PlaybackPort {
  return {
    load,
    stop,
    setPaused: async paused => {
      if (engine.ownsPlayer) await engine.setPaused(paused);
    },
    seek: engine.scheduleSeek,
    setSpeed: async speed => {
      if (engine.ownsPlayer) await engine.setSpeed(speed);
    }
  };
}

export class RoomPlayback {
  private readonly engine: EpisodeEngine;
  readonly room: RoomSession;
  readonly controlled = $derived.by(() => Boolean(this.room.roomState?.media));
  readonly host = $derived.by(() => this.room.role === 'host' && this.controlled);
  readonly guest = $derived.by(() => this.room.role === 'guest' && this.controlled);
  readonly solo = $derived.by(() =>
    this.room.role === 'solo' || this.room.idleHost || (this.room.automatic && this.room.role === 'connecting')
  );
  readonly idle = $derived.by(() => !this.engine.current && this.engine.phase === 'idle' && !this.controlled);
  readonly speed = $derived.by(() => this.controlled && this.room.roomState ? this.room.roomState.speed : this.engine.playback.speed);
  readonly queued = $derived.by(() => this.room.role === 'guest' ? undefined : this.room.queue?.[0]);
  private readonly preparingMedia = $derived.by(() => this.controlled && this.room.roomState?.stage !== 'started');
  readonly preparing = $derived.by(() =>
    this.preparingMedia && this.engine.phase !== 'error' &&
    (this.room.roomState?.stage === 'check' || this.room.wantsPlay || this.room.waitingLabel !== '')
  );
  readonly waitingLabel = $derived.by(() =>
    !this.preparing && this.engine.phase === 'ready' && !this.room.roomState?.playing && this.room.wantsPlay
      ? this.room.waitingLabel : ''
  );
  readonly ended = $derived.by(() => {
    const { phase, playback } = this.engine;
    return phase === 'ready' && playback.paused && playback.duration > 0 &&
      playback.time >= playback.duration - END_OF_FILE_SECONDS;
  });
  readonly downloaded = $derived.by(() => {
    const { current, stats } = this.engine;
    return Boolean(current && stats && (stats.finished || (stats.file_bytes ?? 0) >= current.video.length));
  });
  private readonly transfer = $derived.by(() => {
    if (!this.preparingMedia || !this.engine.current) return;
    const live = this.engine.stats?.live;
    if (live) return { peers: live.peers, downloadMbps: live.download_speed.mbps };
  });
  readonly local = $derived.by((): LocalPlayback => {
    const { current, phase, playback, stats, sampledAt, seekTarget } = this.engine;
    const { time, duration, paused } = playback;
    return {
      loaded: Boolean(current), phase, paused, position: time, sampledAt, duration,
      bufferedAhead: bufferedSecondsAhead(stats, current, duration, time),
      downloaded: this.downloaded,
      fileBytes: current?.video.length ?? 0,
      seeking: seekTarget !== null,
      transfer: this.transfer
    };
  });

  constructor(room: RoomSession, engine: EpisodeEngine, visible: () => boolean, attached: () => boolean) {
    this.room = room;
    this.engine = engine;
    $effect(() => {
      if (room.role === 'host' || room.role === 'guest') room.localChanged(this.local);
    });
    $effect(() => room.setAttached(attached()));
    $effect(() => {
      if (!isAndroid() || !this.preparing || !visible()) return;
      this.keepAwake(true);
      return () => this.keepAwake(false);
    });
  }

  private keepAwake(value: boolean) {
    void callBackend('mobile_player', { action: { type: 'awake', value } }).catch(() => undefined);
  }
}
