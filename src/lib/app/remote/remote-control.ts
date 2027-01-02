import { tick } from 'svelte';
import { OPEN_SELECT } from '$lib/app/playback/player-controls.svelte';
import type { AppSession } from '$lib/app/session.svelte';
import { RemoteEditing } from '$lib/app/remote/editing';
import { RemoteFocus } from '$lib/app/remote/focus';
import type { Direction } from '$lib/app/remote/geometry';

const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right'
};
const SEEK_STEP_SECONDS = 10;
const PLAYER_ENTRY = '.next-episode-prompt button:enabled, .player-transport [data-remote-entry]';
const PLAYER_PROMPT = '.solo-loader button:enabled, .center-vignette button:enabled';

export class RemoteControl {
  private readonly app: AppSession;
  private readonly onBack: () => void;
  private readonly focus = new RemoteFocus();
  private readonly editing = new RemoteEditing();
  private restoring = 0;
  private moving = 0;

  constructor(app: AppSession, onBack: () => void) {
    this.app = app;
    this.onBack = onBack;
  }

  mount(signal: AbortSignal): void {
    const options = { capture: true, signal };
    window.addEventListener('keydown', this.keyDown, options);
    window.addEventListener('focusin', this.editing.focused, options);
    window.addEventListener('focus', this.keepSelection, options);
    const observer = new MutationObserver(this.recover);
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'inert', 'open', 'hidden']
    });
    signal.addEventListener('abort', () => {
      observer.disconnect();
      cancelAnimationFrame(this.restoring);
    });
    this.recover();
  }

  // Radio buttons and tabs select on focus. On a TV they wait for OK.
  private keepSelection = (event: FocusEvent): void => {
    const { target } = event;
    if (target instanceof Element && target.matches('[role="radio"], [role="tab"]')) event.stopPropagation();
  };

  private recover = (): void => {
    cancelAnimationFrame(this.restoring);
    this.restoring = requestAnimationFrame(() => {
      if (this.focus.current) return this.focus.keepInView();
      const { engine, sharing, playerVisible } = this.app;
      const prompted = playerVisible && !this.covered && (engine.phase === 'error' || sharing.preparing || this.app.episodes.loadingSolo);
      if (prompted && this.enter(PLAYER_PROMPT)) return;
      if (!this.playing) this.focus.restore();
    });
  };

  private enter(selector: string): boolean {
    const target = document.querySelector<HTMLElement>(selector);
    if (target) this.focus.focus(target);
    return target !== null;
  }

  private get covered(): boolean {
    return this.app.panelOpen || this.app.providerPromptOpen || Boolean(this.app.ratingDialog);
  }

  private get playing(): boolean {
    const { engine, playerVisible } = this.app;
    return playerVisible && !this.covered && (engine.current !== null || engine.phase === 'connecting');
  }

  private get watching(): boolean {
    const { current } = this.focus;
    if (!this.playing || current?.closest('[data-remote-float]')) return false;
    return !current || !this.app.controls.visible;
  }

  private keyDown = (event: KeyboardEvent): void => {
    if (!event.isTrusted || event.isComposing || !this.handle(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  private handle(event: KeyboardEvent): boolean {
    const { key } = event;
    if (key === 'Escape' || key === 'BrowserBack' || key === 'GoBack') {
      this.onBack();
      return true;
    }
    if (key.startsWith('Media')) return this.media(key);
    const direction = ARROWS[key];
    if (!direction && key !== 'Enter') return false;
    if (this.nativeMenuKey(key)) return false;
    if (this.watching) this.focus.current?.blur();
    else if (this.playing) this.app.controls.reveal();
    return direction ? this.arrow(direction, event.repeat) : this.confirm(event);
  }

  private nativeMenuKey(key: string) {
    const volume = this.focus.current?.closest('[data-remote-volume]');
    const menu = document.querySelector(OPEN_SELECT);
    if (!menu && !volume) return false;
    if (this.playing) this.app.controls.reveal();
    const sideways = key === 'ArrowLeft' || key === 'ArrowRight';
    if (volume) return sideways || key === 'Enter';
    return !sideways || !menu?.matches('.player-track');
  }

  private arrow(direction: Direction, held: boolean): boolean {
    const element = this.focus.current;
    const sideways = direction === 'left' || direction === 'right';
    if (this.watching) this.watch(direction);
    else if (sideways && element?.closest('[data-remote-seek]')) this.seek(direction);
    else if (sideways && element?.closest('[data-remote-row]')) return false;
    else if (element && this.editing.keeps(element, direction)) return false;
    else this.step(direction, held);
    return true;
  }

  private step(direction: Direction, held: boolean): void {
    if (held && this.moving) return;
    cancelAnimationFrame(this.moving);
    this.moving = requestAnimationFrame(() => (this.moving = 0));
    this.focus.move(direction);
  }

  private watch(direction: Direction): void {
    this.app.controls.reveal();
    if (direction === 'left' || direction === 'right') return this.seek(direction);
    void tick().then(() => {
      if (!this.enter(PLAYER_PROMPT) && !this.enter(PLAYER_ENTRY)) this.focus.restore();
    });
  }

  private seek(direction: Direction): void {
    void this.app.controls.seekRelative(direction === 'left' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS);
  }

  private confirm(event: KeyboardEvent): boolean {
    if (event.repeat) return true;
    const element = this.focus.current;
    if (this.watching || element?.closest('[data-remote-seek]')) {
      this.app.controls.reveal();
      void this.app.controls.toggle();
      return true;
    }
    if (!element || this.editing.press(element)) return true;
    this.focus.remember(element);
    if (!element.matches('[role="radio"], [role="checkbox"]')) return false;
    element.click();
    return true;
  }

  media(key: string): boolean {
    const { engine, controls, sharing } = this.app;
    if (!this.playing && !this.covered && (key === 'MediaPlay' || key === 'MediaPlayPause')) {
      const card = this.focus.current?.closest('.poster-card');
      const play = card?.querySelector<HTMLButtonElement>('[data-remote-play]:enabled');
      play?.click();
      return !!play;
    }
    if (!this.playing || !['MediaPlayPause', 'MediaPlay', 'MediaPause'].includes(key)) return false;
    const paused = sharing.controlled ? !sharing.room.wantsPlay : engine.playback.paused;
    controls.reveal();
    if (key === 'MediaPlayPause' || (key === 'MediaPlay') === paused) void controls.toggle();
    return true;
  }

  // Closes the layers that only exist on a TV before the regular Back handling runs.
  back(): boolean {
    if (this.editing.stop()) return true;
    const { app } = this;
    if (this.covered) return false;
    if (app.updates.status && app.updates.status.phase !== 'downloading') {
      app.updates.status = null;
      return true;
    }
    if (!this.playing || this.watching || app.engine.playback.paused || app.engine.phase === 'error') return false;
    this.focus.current?.blur();
    app.controls.hide();
    return true;
  }
}
