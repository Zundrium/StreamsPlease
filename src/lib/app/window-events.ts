import { getCurrentWindow } from '@tauri-apps/api/window';
import { OPEN_SELECT } from '$lib/app/playback/player-controls.svelte';
import { RemoteControl } from '$lib/app/remote/remote-control';
import type { AppSession } from '$lib/app/session.svelte';
import { callBackend, connectMobileEvents, isDesktop, isTelevision } from '$lib/backend/invoke';
import { resolvePlayerShortcut, type PlayerShortcut } from '$lib/player/controls/shortcuts';
import { errorMessage } from '$lib/shared/errors';
import { isRecord } from '$lib/shared/guards';

const SEEK_STEP_SECONDS = 10;

function keyDown(app: AppSession, event: KeyboardEvent) {
  if (event.defaultPrevented || app.ratingDialog || app.providerPromptOpen) return;
  const { key, code, target } = event;
  const fromEditable = target instanceof Element && target.matches('input, textarea, select, button, [role="slider"]');
  const shortcut = resolvePlayerShortcut({ key, code, fromEditable }, {
    roomPanelOpen: app.panelOpen,
    fullscreen: app.layout.fullscreen,
    trailerOpen: app.trailers.openPlayer,
    episodeLoaded: Boolean(app.engine.torrents.current)
  });
  if (!shortcut) return;
  if (shortcut === 'toggle-playback') event.preventDefault();
  runShortcut(app, shortcut);
}

function runShortcut(app: AppSession, shortcut: PlayerShortcut) {
  const { controls, trailers, layout, together } = app;
  const actions: Record<PlayerShortcut, () => unknown> = {
    'close-room-panel': together.close,
    'exit-fullscreen': () => layout.toggleFullscreen(false),
    'close-trailer': trailers.close,
    'toggle-playback': controls.toggle,
    'seek-backward': () => controls.seekRelative(-SEEK_STEP_SECONDS),
    'seek-forward': () => controls.seekRelative(SEEK_STEP_SECONDS),
    'toggle-mute': controls.toggleMute,
    'toggle-fullscreen': () => (trailers.openPlayer || app.playerVisible) && layout.toggleFullscreen()
  };
  void Promise.resolve().then(actions[shortcut])
    .catch(reason => console.warn(`The ${shortcut} shortcut failed.`, reason));
}

function closePopup() {
  const volume = document.querySelector<HTMLButtonElement>('[data-volume-trigger][aria-expanded="true"]');
  if (volume) {
    volume.click();
    return true;
  }
  if (!document.querySelector(OPEN_SELECT)) return false;
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
}

function panelBack(app: AppSession) {
  if (app.providerPromptOpen) return app.providerPrompt.dismiss();
  const cancel = document.querySelector<HTMLElement>('[role="dialog"] [data-mobile-back]');
  return cancel ? cancel.click() : app.together.close();
}

async function mobileBack(app: AppSession, remote?: RemoteControl) {
  if (remote && (closePopup() || remote.back())) return;
  if (app.panelOpen || app.providerPromptOpen) return panelBack(app);
  if (app.ratingDialog) {
    app.ratings.dialog = null;
    return;
  }
  if (closePopup()) return;
  if (app.layout.fullscreen) return app.layout.toggleFullscreen(false);
  const back = document.querySelector<HTMLElement>('[data-mobile-back]');
  if (back) return back.click();
  if (app.playerVisible && app.episodes.playing) return app.episodes.returnToDetails();
  if (app.view !== 'library') return app.navigate('library');
  await callBackend('mobile_player', { action: { type: 'background' } });
}

function visibilityChanged(app: AppSession) {
  app.hidden = document.hidden;
  if (!app.hidden) return;
  if (app.trailers.state) void app.trailers.controller.pause();
  else void app.controls.pauseEpisode();
}

function mobileEvent(app: AppSession, message: unknown, remote?: RemoteControl) {
  if (!isRecord(message)) return;
  if (message.event === 'back') void mobileBack(app, remote);
  else if (message.event === 'tvKey') remote?.media(String(message.key));
  else app.engine.mobile?.receive(message);
}

function startRuntime(app: AppSession, remote?: RemoteControl) {
  const { engine, room, together } = app;
  if (engine.mobile) {
    void connectMobileEvents(message => mobileEvent(app, message, remote))
      .catch(reason => (engine.error = errorMessage(reason)));
  }
  if (isDesktop()) void getCurrentWindow().show().catch(() => undefined);
  void room.leave().then(() => together.init());
  app.updates.start();
  void callBackend('runtime_info').then(runtime => (engine.runtime = runtime))
    .catch(reason => (engine.error = String(reason)));
}

function connectRemote(app: AppSession, signal: AbortSignal) {
  if (!isTelevision()) return;
  const remote: RemoteControl = new RemoteControl(app, () => void mobileBack(app, remote));
  remote.mount(signal);
  return remote;
}

export function mountWindow(app: AppSession) {
  const events = new AbortController();
  const { signal } = events;
  startRuntime(app, connectRemote(app, signal));
  app.hidden = document.hidden;
  window.addEventListener('resize', app.layout.resize, { signal });
  window.addEventListener('scroll', app.layout.scroll, { capture: true, signal });
  window.addEventListener('keydown', event => keyDown(app, event), { signal });
  document.addEventListener('visibilitychange', () => visibilityChanged(app), { signal });
  app.layout.resize();
  return () => {
    events.abort();
    app.dispose();
  };
}
