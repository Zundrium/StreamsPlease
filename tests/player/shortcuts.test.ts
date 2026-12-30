import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePlayerShortcut, type ShortcutContext } from '$lib/player/controls/shortcuts';

const idle: ShortcutContext = { roomPanelOpen: false, fullscreen: false, trailerOpen: false, episodeLoaded: true };
const key = (keyName: string, code = keyName, fromEditable = false) => ({ key: keyName, code, fromEditable });

test('escape closes the innermost layer first', () => {
  const all = { ...idle, fullscreen: true, trailerOpen: true };
  assert.equal(resolvePlayerShortcut(key('Escape'), { ...all, roomPanelOpen: true }), 'close-room-panel');
  assert.equal(resolvePlayerShortcut(key('Escape', 'Escape', true), { ...idle, roomPanelOpen: true }), 'close-room-panel');
  assert.equal(resolvePlayerShortcut(key(' ', 'Space'), { ...idle, roomPanelOpen: true }), null);
  assert.equal(resolvePlayerShortcut(key('Escape'), all), 'exit-fullscreen');
  assert.equal(resolvePlayerShortcut(key('Escape'), { ...idle, trailerOpen: true }), 'close-trailer');
  assert.equal(resolvePlayerShortcut(key('Escape', 'Escape', true), { ...idle, fullscreen: true }), 'exit-fullscreen');
  assert.equal(resolvePlayerShortcut(key('Escape'), idle), null);
});

test('media keys need an active player and are ignored in form fields', () => {
  assert.equal(resolvePlayerShortcut(key(' ', 'Space'), idle), 'toggle-playback');
  assert.equal(resolvePlayerShortcut(key('ArrowLeft'), idle), 'seek-backward');
  assert.equal(resolvePlayerShortcut(key('ArrowRight'), idle), 'seek-forward');
  assert.equal(resolvePlayerShortcut(key('M', 'KeyM'), idle), 'toggle-mute');
  assert.equal(resolvePlayerShortcut(key('f', 'KeyF'), { ...idle, episodeLoaded: false, trailerOpen: true }), 'toggle-fullscreen');
  assert.equal(resolvePlayerShortcut(key(' ', 'Space'), { ...idle, episodeLoaded: false }), null);
  assert.equal(resolvePlayerShortcut(key(' ', 'Space', true), idle), null);
  assert.equal(resolvePlayerShortcut(key('x', 'KeyX'), idle), null);
});
