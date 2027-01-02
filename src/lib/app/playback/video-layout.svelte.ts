import { untrack } from 'svelte';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { callBackend, isAndroid, isDesktop, isTauri } from '$lib/backend/invoke';
import { HIDDEN_VIDEO_MARGINS, relativePlacement, viewportMargins, type InlinePlacement } from '$lib/player/controls/viewport';
import type { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';

type LayoutBindings = {
  playerVisible: () => boolean;
  trailerVisible: () => boolean;
  closeTrailer: () => void;
  revealControls: () => void;
};

const BACKDROP_TIMEOUT_MS = 250;

export class VideoLayout {
  private readonly engine: EpisodeEngine;
  private readonly bindings: LayoutBindings;
  private anchor: HTMLElement | null = null;
  private timers = new Set<number>();
  private frames = new Set<number>();
  content = $state<HTMLElement | null>(null);
  video = $state<HTMLElement | null>(null);
  trailer = $state<HTMLElement | null>(null);
  fullscreen = $state(false);
  backdrop = $state(!isAndroid());
  placement = $state<InlinePlacement | null>(null);
  readonly inline = $derived.by(() => Boolean(this.bindings.trailerVisible() && this.placement && !this.fullscreen));
  readonly overVideo = $derived.by(() => this.bindings.trailerVisible() ? !this.inline : this.bindings.playerVisible());

  constructor(engine: EpisodeEngine, bindings: LayoutBindings) {
    this.engine = engine;
    this.bindings = bindings;
    $effect(() => this.observeViewport());
    $effect(() => this.observeAnchor());
    $effect(() => this.syncVisibility());
    $effect(() => this.syncBackdrop());
    $effect(() => {
      if (this.fullscreen && !this.bindings.playerVisible() && !this.bindings.trailerVisible()) {
        untrack(() => void this.toggleFullscreen(false));
      }
    });
  }

  get trailerStyle() {
    if (!this.inline || !this.placement) return '';
    const { left, top, width, height } = this.placement;
    return `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
  }

  private get viewport() {
    return this.bindings.trailerVisible() ? this.trailer : this.video;
  }

  private observeViewport() {
    const viewport = this.viewport;
    if (!viewport) return;
    const observer = new ResizeObserver(() => void this.sync());
    observer.observe(viewport);
    return () => observer.disconnect();
  }

  private observeAnchor() {
    const visible = this.bindings.trailerVisible();
    const anchor = this.anchor;
    const host = this.content;
    if (!visible || !anchor || !host) return;
    const update = () => {
      if (anchor.isConnected) this.scheduleSync();
      else this.bindings.closeTrailer();
    };
    const observer = new MutationObserver(update);
    observer.observe(host, { childList: true, subtree: true });
    update();
    return () => observer.disconnect();
  }

  private syncVisibility() {
    const player = this.bindings.playerVisible();
    const trailer = this.bindings.trailerVisible();
    if (!isTauri() || !this.engine.mpv.ready) return;
    if (player || trailer) this.frame(() => void this.sync());
    else void this.hide().catch(() => undefined);
  }

  private syncBackdrop() {
    if (!isAndroid()) return;
    if (this.overVideo) return this.openBackdrop();
    this.frame(() => this.frame(() => {
      if (!this.overVideo) void this.paintBackdrop(false);
    }));
  }

  private openBackdrop() {
    let open = true;
    const uncover = () => {
      if (open) this.backdrop = true;
    };
    const timer = window.setTimeout(uncover, BACKDROP_TIMEOUT_MS);
    void this.paintBackdrop(true).then(uncover);
    return () => {
      open = false;
      window.clearTimeout(timer);
      this.backdrop = false;
    };
  }

  private async paintBackdrop(value: boolean) {
    await callBackend('mobile_player', { action: { type: 'backdrop', value } }).catch(() => undefined);
  }

  setAnchor(anchor: HTMLElement | null) {
    this.anchor = anchor;
    this.placement = null;
    this.updatePlacement();
  }

  updatePlacement() {
    if (!this.anchor?.isConnected || !this.content) return;
    this.placement = relativePlacement(this.anchor.getBoundingClientRect(), this.content.getBoundingClientRect());
  }

  margins() {
    const viewport = this.viewport;
    return viewport ? viewportMargins(viewport.getBoundingClientRect(), window.innerWidth, window.innerHeight) : null;
  }

  hide() {
    return this.engine.mpv.run(player => player.setMargins(HIDDEN_VIDEO_MARGINS));
  }

  async sync() {
    if (this.engine.owner === 'transition') return;
    const margins = this.margins();
    if (margins) await this.engine.mpv.syncMargins(margins);
  }

  private frame(run: () => void) {
    const id = window.requestAnimationFrame(() => {
      this.frames.delete(id);
      run();
    });
    this.frames.add(id);
  }

  private refresh = () => {
    this.updatePlacement();
    void this.sync();
  };

  syncAfter(delay: number) {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      this.refresh();
    }, delay);
    this.timers.add(id);
  }

  scheduleSync() {
    this.frame(() => this.frame(this.refresh));
    this.syncAfter(180);
    this.syncAfter(320);
  }

  resize = () => {
    this.refresh();
    if (isDesktop()) {
      void getCurrentWindow().isFullscreen()
        .then(value => (this.fullscreen = value))
        .catch(() => undefined);
    }
  };

  scroll = () => {
    if (this.anchor && !this.fullscreen) this.refresh();
  };

  async setFullscreen(value: boolean) {
    if (!isTauri() || this.fullscreen === value) return;
    if (isAndroid()) await callBackend('mobile_player', { action: { type: 'fullscreen', value } });
    else await callBackend('window_fullscreen', { value });
    this.fullscreen = value;
  }

  toggleFullscreen = async (value = !this.fullscreen) => {
    await this.setFullscreen(value);
    this.bindings.revealControls();
    this.scheduleSync();
  };

  dispose() {
    for (const id of this.frames) window.cancelAnimationFrame(id);
    for (const id of this.timers) window.clearTimeout(id);
    this.frames.clear();
    this.timers.clear();
  }
}
