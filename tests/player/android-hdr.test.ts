import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import test from 'node:test';
import { androidFixture } from './android-hdr.svelte.ts';

test('Android waits for a confirmed direct video frame before accepting audio progress', async t => {
  const player = androidFixture(t);
  await player.open();
  assert.deepEqual(player.modes(), [true]);
  player.property('video-params/gamma', 'pq');
  player.property('duration', 120);
  player.property('paused-for-cache', false);
  player.property('time-pos', 42);
  assert.equal(player.engine.phase, 'buffering');
  player.event('playback-restart');
  assert.equal(player.engine.phase, 'ready');
  assert.equal(player.engine.dynamicRange, 'HDR');
});

test('Android recreates its renderer only when the required output changes and preserves controls', async t => {
  const player = androidFixture(t);
  await player.open();
  player.event('playback-restart');
  player.property('volume', 63);
  player.property('speed', 1.25);
  await player.open('Film.1080p');
  await player.open('Film.720p');
  assert.deepEqual(player.modes(), [true, false]);
  assert.equal(player.actions.filter(action => action.type === 'destroy').length, 1);
  assert.ok(player.actions.some(action => action.type === 'volume' && action.value === 63));
  assert.ok(player.actions.some(action => action.type === 'speed' && action.value === 1.25));
});

test('Android retries with normal video output when the direct decoder cannot render a frame', async t => {
  const player = androidFixture(t);
  await player.open();
  player.event('end-file', 'error');
  t.mock.timers.tick(5_000);
  await settle();
  assert.deepEqual(player.modes(), [true, false]);
  assert.equal(player.actions.filter(action => action.type === 'load' && action.start === 42).length, 2);
  assert.equal(player.engine.phase, 'ready');
});

test('a standard Android display or an unsupported video format keeps the existing renderer', async t => {
  const player = androidFixture(t);
  player.formats = [];
  await player.open();
  player.formats = ['hdr10'];
  await player.open('Film.2160p.Dolby.Vision');
  assert.deepEqual(player.modes(), [false]);
});

test('an unlabelled Android stream can switch once when mpv identifies HDR during startup', async t => {
  const player = androidFixture(t);
  await player.open('Film.2160p');
  player.property('video-params/gamma', 'pq');
  await settle();
  player.property('video-params/gamma', 'pq');
  player.event('playback-restart');
  await settle();
  assert.deepEqual(player.modes(), [false, true]);
  assert.equal(player.engine.phase, 'ready');
  assert.equal(player.engine.dynamicRange, 'HDR');
});

test('late color changes cannot interrupt Android video that already started', async t => {
  const player = androidFixture(t);
  await player.open('Film.2160p');
  player.property('video-params/gamma', 'bt.1886');
  player.event('playback-restart');
  player.property('video-params/gamma', 'pq');
  await settle();
  assert.deepEqual(player.modes(), [false]);
  assert.equal(player.engine.phase, 'ready');
});
