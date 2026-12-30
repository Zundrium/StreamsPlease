import { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';
import { RoomPlayback, roomPort } from '$lib/app/playback/room-playback.svelte';
import { callBackend, connectMobileEvents, isAndroid } from '$lib/backend/invoke';
import { NearbySession } from '$lib/nearby/session.svelte';
import { createRoomChannel } from '$lib/room/transport';
import type { RoomMedia } from '$lib/room/protocol';
import { RoomSession } from '$lib/room/session.svelte';
import { errorMessage } from '$lib/shared/errors';
import { isRecord } from '$lib/shared/guards';

const FULL_FRAME = { top: 0, bottom: 0, left: 0, right: 0 };

export class TvSession {
  readonly nearby = new NearbySession(callBackend, createRoomChannel);
  modules = $state('');
  joining = $state(false);
  visible = $state(true);
  offline = $state.raw<RoomMedia | null>(null);
  private readonly onExit: () => void;
  private disposed = false;
  private listening = false;
  readonly engine = new EpisodeEngine({
    language: () => 'en',
    margins: () => FULL_FRAME,
    startPaused: () => true,
    onClear: () => undefined,
    trailerActive: () => false,
    trailerEvent: () => undefined,
    trailerProperty: () => undefined
  });
  readonly room = new RoomSession({
    port: roomPort(this.engine, async (media, position) => {
      await this.engine.start(media, position);
    }, () => this.stop()),
    onLeave: () => void this.stop(),
    keepOnHostLoss: media => {
      if (!this.engine.live) return false;
      this.offline = media;
      return true;
    }
  });
  readonly sharing = new RoomPlayback(this.room, this.engine, () => this.visible, () => this.visible);
  readonly media = $derived(this.offline ?? this.room.roomState?.media);
  readonly paused = $derived(this.offline ? this.engine.playback.paused : !this.room.wantsPlay);
  readonly checking = $derived(this.room.roomState?.stage === 'check');
  readonly confirmed = $derived(this.room.roster.some(person => person.id === this.room.selfId && person.confirmed));
  readonly ready = $derived(this.engine.phase === 'ready' && (Boolean(this.offline) || this.room.selfPhase === 'ready'));
  readonly disconnected = $derived(!this.offline && this.room.role === 'solo' && Boolean(this.room.error || this.room.closeReason));

  constructor(onExit: () => void) {
    this.onExit = onExit;
  }

  private async stop() {
    this.engine.suspend();
    await this.engine.torrents.stop();
    if (this.engine.current) return;
    this.engine.phase = 'idle';
    this.engine.error = '';
  }

  private onCode = (modules: string | null) => {
    this.modules = modules ?? '';
    this.joining = modules === null;
    if (this.joining) this.nearby.stop();
  };

  start = async () => {
    if (this.disposed || this.offline || this.room.role !== 'solo') return;
    this.modules = '';
    this.joining = false;
    const onNearby = this.nearby.listen();
    await this.room.join({ onCode: this.onCode, onNearby }, 'TV');
  };

  private receive = (message: unknown) => {
    if (this.disposed || !isRecord(message)) return;
    if (message.event === 'back') void this.back();
    else if (message.event === 'tvKey' && typeof message.key === 'string') this.press(message.key);
    else this.engine.mobile?.receive(message);
  };

  private async open() {
    try {
      if (isAndroid() && !this.listening) {
        await connectMobileEvents(this.receive);
        await callBackend('mobile_player', { action: { type: 'fullscreen', value: true } });
        this.listening = true;
      }
      await this.start();
    } catch (reason) {
      this.room.error = errorMessage(reason);
    }
  }

  back = async () => {
    if (this.nearby.prompt && !this.nearby.waiting) return this.nearby.decide(false);
    const cancelling = this.nearby.waiting || this.joining;
    this.nearby.stop();
    await this.leave(cancelling);
  };

  private async leave(cancelling: boolean) {
    if (this.offline) {
      await this.stop();
      this.offline = null;
      await this.start();
    } else if (this.room.role === 'guest' || (cancelling && this.room.role === 'connecting')) {
      await this.room.leave();
      await this.start();
    } else {
      await this.room.leave();
      if (isAndroid()) await callBackend('mobile_player', { action: { type: 'fullscreen', value: false } }).catch(() => undefined);
      this.onExit();
    }
  }

  press = (key = 'Enter') => {
    if (this.nearby.prompt) return void this.confirm(key);
    if (this.disconnected) return void this.open();
    if (this.offline) return void this.pressOffline(key);
    if (this.room.role !== 'guest' || this.room.link !== 'connected' || !this.media) return;
    if (this.engine.phase === 'error') return void this.retry();
    if (this.checking) return this.room.confirm();
    if (key === 'MediaPlay') this.room.play();
    else if (key === 'MediaPause' || this.room.wantsPlay) this.room.pause();
    else this.room.play();
  };

  private confirm(key: string) {
    if (key === 'Enter' && this.visible) void this.nearby.decide(true);
  }

  private async pressOffline(key: string) {
    if (this.engine.phase === 'error') return this.retry();
    const pause = key === 'MediaPause' || (key !== 'MediaPlay' && !this.paused);
    try {
      await this.engine.setPaused(pause);
    } catch (reason) {
      this.engine.fail(errorMessage(reason));
    }
  }

  private async retry() {
    const { current } = this.engine;
    if (current) await this.engine.retry(current);
    else if (this.media) await this.engine.start(this.media, this.room.position);
  }

  private keyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    if (event.key === 'Escape' || event.key === 'BrowserBack') return void this.back();
    if (!['Enter', ' ', 'MediaPlayPause', 'MediaPlay', 'MediaPause'].includes(event.key)) return;
    event.preventDefault();
    this.press(event.key);
  };

  private visibility = () => {
    this.visible = !document.hidden;
    if (!this.visible && this.room.role === 'connecting' && !this.joining) {
      this.nearby.stop();
      void this.room.leave();
    }
    if (this.visible && this.room.role === 'solo' && !this.disconnected) void this.start();
  };

  mount = () => {
    this.visible = !document.hidden;
    const events = new AbortController();
    window.addEventListener('keydown', this.keyDown, { signal: events.signal });
    document.addEventListener('visibilitychange', this.visibility, { signal: events.signal });
    void this.open();
    return () => {
      this.disposed = true;
      this.nearby.stop();
      events.abort();
      this.room.dispose();
      this.engine.dispose();
    };
  };
}
