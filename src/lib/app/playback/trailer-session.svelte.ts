import { tick } from 'svelte';
import type { MpvEvent } from 'tauri-plugin-libmpv-api';
import { callBackend, isTauri } from '$lib/backend/invoke';
import type { EpisodeEngine, PropertyEvent } from '$lib/app/playback/episode-engine.svelte';
import type { VideoLayout } from '$lib/app/playback/video-layout.svelte';
import type { AppView } from '$lib/app/navigation';
import { HIDDEN_VIDEO_MARGINS } from '$lib/player/controls/viewport';
import type { MpvCommands } from '$lib/player/mpv/client';
import { TRAILER_LOAD_OPTIONS } from '$lib/player/mpv/options';
import { restoreEpisode, type EpisodeSnapshot } from '$lib/player/streaming/restore-episode';
import { TrailerPlayerController } from '$lib/player/trailers/controller';
import type { TrailerPlaybackState } from '$lib/player/trailers/playback';
import { isSupportedTrailerUrl } from '$lib/player/trailers/links';
import type { TrailerPlaybackRequest } from '$lib/player/trailers/request';
import { errorMessage } from '$lib/shared/errors';
import type { CurrentTorrent } from '$lib/torrent/types';

type TrailerContext = {
  anchor: HTMLElement | null;
  visibility: string;
  resume: EpisodeSnapshot | null;
  requiresReload: boolean;
  fullscreen: boolean;
};
type Cancelled = () => boolean;
type TrailerBindings = { view: () => AppView; pause: () => Promise<void> };

export class TrailerSession {
  private readonly engine: EpisodeEngine;
  private readonly layout: VideoLayout;
  private readonly bindings: TrailerBindings;
  private origin = $state<AppView | null>(null);
  private loadedPath = $state('');
  private outgoingPath = '';
  state = $state<TrailerPlaybackState | null>(null);
  readonly openPlayer = $derived(this.state !== null);
  readonly fromDiscovery = $derived(this.origin === 'discovery');
  readonly ready = $derived(
    (this.state?.status === 'ready' || this.state?.status === 'buffering') && Boolean(this.loadedPath)
  );
  readonly controller = new TrailerPlayerController<TrailerContext>({
    open: request => this.open(request),
    prepare: (context, request, _, cancelled) => this.prepare(context, request, cancelled),
    load: (request, initial, cancelled, replacing) => this.load(request, initial, cancelled, replacing),
    abort: (context, replaced) => this.stop(context, replaced),
    teardown: (context, replaced) => this.teardown(context, replaced),
    setPaused: paused => this.engine.mpv.run(player => player.setFlag('pause', paused)),
    seek: time => this.engine.mpv.run(player => player.seek(time)),
    setVolume: volume => this.engine.mpv.run(player => player.setNumber('volume', volume)),
    setMuted: muted => this.engine.mpv.run(player => player.setFlag('mute', muted))
  }, state => this.update(state), message => {
    this.engine.fail(`The trailer player could not close cleanly: ${message}`);
  });

  constructor(engine: EpisodeEngine, layout: VideoLayout, bindings: TrailerBindings) {
    this.engine = engine;
    this.layout = layout;
    this.bindings = bindings;
    $effect(() => {
      const view = bindings.view();
      if (!this.state || !this.origin || view === this.origin) return;
      this.origin = null;
      void this.close();
    });
  }

  play = async (request: TrailerPlaybackRequest) => {
    if (!isTauri()) return;
    const { volume, muted } = this.engine.playback;
    await this.controller.start(request, volume, muted);
  };

  close = () => this.controller.close();

  private update(state: TrailerPlaybackState | null) {
    const opening = state?.status === 'searching' && (this.state?.status !== 'searching' || this.state.url !== state.url);
    const loaded = (state?.status === 'ready' || state?.status === 'buffering') && this.state?.status === 'searching';
    if (!state || opening) {
      const replacing = state && this.state && this.state.status !== 'error' && this.state.url !== state.url;
      this.outgoingPath = replacing ? this.loadedPath : '';
      this.loadedPath = '';
    }
    this.state = state;
    if (opening || loaded) this.layout.scheduleSync();
  }

  property(event: PropertyEvent) {
    if (event.name === 'video-params/gamma' || event.name === 'video-target-params/gamma') return;
    if (event.name === 'path') {
      if (typeof event.data === 'string' && event.data !== this.outgoingPath && isSupportedTrailerUrl(event.data)) {
        this.loadedPath = event.data;
        this.layout.scheduleSync();
      }
    } else if (event.name !== 'track-list' && event.name !== 'chapter-list' && event.name !== 'speed') {
      this.controller.handleProperty(event.name, event.data);
    }
  }

  event(event: MpvEvent) {
    if (event.event === 'video-reconfig') this.layout.scheduleSync();
    this.controller.handleEvent(event);
  }

  private snapshot(torrent: CurrentTorrent): EpisodeSnapshot {
    return { torrent, playback: { ...this.engine.playback, paused: true }, tracks: [...this.engine.tracks] };
  }

  private open(request: TrailerPlaybackRequest): TrailerContext {
    const anchor = request.viewport?.isConnected ? request.viewport : null;
    const torrent = this.engine.stream.torrent;
    const context = {
      anchor, visibility: anchor?.style.visibility ?? '', fullscreen: this.layout.fullscreen,
      resume: torrent ? this.snapshot(torrent) : null,
      requiresReload: Boolean(torrent && this.engine.phase !== 'ready')
    };
    this.engine.suspend();
    this.origin = this.bindings.view();
    this.layout.setAnchor(anchor);
    if (anchor) anchor.style.visibility = 'hidden';
    return context;
  }

  private async prepare(context: TrailerContext, request: TrailerPlaybackRequest, cancelled: Cancelled) {
    if (!isSupportedTrailerUrl(request.url)) {
      throw new Error('This trailer provider is not supported by the desktop player.');
    }
    await this.engine.operations.settled();
    if (!cancelled() && this.engine.stream.torrent) await this.bindings.pause();
    const torrent = this.engine.stream.torrent;
    if (torrent && context.resume?.torrent === torrent) context.resume = this.snapshot(torrent);
    if (!cancelled()) await this.prepareRuntime(cancelled);
  }

  private async prepareRuntime(cancelled: Cancelled) {
    const runtime = this.engine.runtime ?? await callBackend('runtime_info');
    if (cancelled()) return;
    this.engine.runtime = runtime;
    if (!runtime.mpvAvailable) throw new Error('The bundled in-process video engine is unavailable.');
    if (!runtime.trailerAvailable) throw new Error('The bundled YouTube trailer resolver is unavailable.');
    await this.engine.mpv.ensure();
    if (cancelled()) return;
    this.engine.owner = 'transition';
    await tick();
    if (cancelled()) return;
    this.layout.updatePlacement();
    this.engine.owner = 'trailer';
    await this.layout.sync();
  }

  private async load(
    request: TrailerPlaybackRequest, initial: TrailerPlaybackState, cancelled: Cancelled, replacing: boolean
  ) {
    if (replacing) {
      this.engine.owner = 'transition';
      await tick();
      if (cancelled()) return;
      await this.engine.mpv.run(player => player.setMargins({ top: 1 }));
      if (cancelled()) return;
    }
    this.engine.owner = 'trailer';
    await this.engine.mpv.run(player => this.loadFile(player, request.url, initial, cancelled));
  }

  private async loadFile(player: MpvCommands, url: string, initial: TrailerPlaybackState, cancelled: Cancelled) {
    await player.setNumber('speed', 1);
    if (cancelled()) return;
    await player.setNumber('volume', initial.volume);
    if (cancelled()) return;
    await player.setFlag('mute', initial.muted);
    if (cancelled()) return;
    await player.loadFile(url, TRAILER_LOAD_OPTIONS);
  }

  private async stop(context: TrailerContext, replaced: boolean) {
    this.engine.owner = 'transition';
    const { mpv } = this.engine;
    if (!isTauri() || !mpv.ready) return;
    const failures: string[] = [];
    const attempt = (operation: (player: MpvCommands) => Promise<void>) =>
      mpv.run(operation).catch(reason => failures.push(errorMessage(reason)));
    await attempt(player => player.setMargins(HIDDEN_VIDEO_MARGINS));
    if (replaced) await attempt(player => player.stop());
    else if (context.resume) await attempt(player => player.setFlag('pause', true));
    if (failures.length) await this.reset(context, failures);
  }

  private async reset(context: TrailerContext, failures: string[]) {
    try {
      await this.engine.mpv.destroy();
      context.requiresReload = Boolean(context.resume);
    } catch (reason) {
      throw new Error(`${failures.join(' ')} The mpv instance also could not be reset: ${errorMessage(reason)}`);
    }
  }

  private async teardown(context: TrailerContext, replaced: boolean) {
    await this.stop(context, replaced);
    await this.layout.setFullscreen(context.fullscreen).catch(() => undefined);
    try {
      if (context.resume) await this.resume(context.resume, replaced || context.requiresReload);
    } catch (reason) {
      if (context.resume?.torrent === this.engine.stream.torrent) {
        this.engine.fail(`The episode could not be restored after the trailer: ${errorMessage(reason)}`);
      }
    } finally {
      await this.restoreLayout(context);
    }
  }

  private async restoreLayout(context: TrailerContext) {
    this.engine.owner = 'episode';
    this.origin = null;
    if (context.anchor?.isConnected) context.anchor.style.visibility = context.visibility;
    this.layout.setAnchor(null);
    if (this.bindings.view() === 'player' && this.engine.stream.torrent) this.layout.scheduleSync();
    else if (isTauri() && this.engine.mpv.ready) await this.layout.hide().catch(() => undefined);
  }

  private resume(snapshot: EpisodeSnapshot, reload: boolean) {
    const { engine } = this;
    return restoreEpisode(snapshot, isTauri() && reload, {
      current: () => engine.stream.torrent,
      streamUrl: engine.streamUrl,
      loadAndWait: (url, path) => engine.mpv.loadAndWait(url, path),
      run: operation => engine.mpv.run(operation),
      commit: ({ playback, tracks }) => {
        engine.owner = 'episode';
        engine.playback = { ...playback, paused: true };
        engine.tracks = tracks;
      }
    });
  }
}
