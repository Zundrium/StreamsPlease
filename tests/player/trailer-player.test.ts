import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_TRAILER_STREAM_RETRIES, trailerStreamEndedEarly
} from '$lib/player/trailers/media';
import { setImmediate as settle } from 'node:timers/promises';
import { TrailerFixture, REQUEST, OTHER } from './trailer-fixture.ts';

test('an instant jump to the end is recognized as a failed stream', () => {
  assert.ok(trailerStreamEndedEarly(130, 130, 0.2));
  assert.ok(!trailerStreamEndedEarly(129.5, 130, 128));
  assert.ok(!trailerStreamEndedEarly(60, 130, 0.2));
  assert.ok(!trailerStreamEndedEarly(4, 4, 0));
});

test('a trailer whose stream is refused is resolved again, then reports an error', async () => {
  const player = new TrailerFixture();
  await player.start();
  assert.equal(player.loads.length, 1);

  await exhaustRetries(player);
  player.becomeReady();
  player.controller.handleProperty('time-pos', 130);
  await settle();
  assert.equal(player.loads.length, MAX_TRAILER_STREAM_RETRIES + 1);
  assert.equal(player.state()?.status, 'error');
  assert.match(player.state()?.error ?? '', /refused the trailer stream/);
  player.controller.dispose();
});

async function exhaustRetries(player: TrailerFixture) {
  for (let attempt = 1; attempt <= MAX_TRAILER_STREAM_RETRIES; attempt += 1) {
    player.becomeReady();
    assert.equal(player.state()?.status, 'ready');
    player.controller.handleProperty('time-pos', 130);
    await settle();
    assert.equal(player.loads.length, attempt + 1);
    assert.equal(player.state()?.status, 'searching');
  }
}

test('an end position observed before the trailer is ready still triggers a new resolve', async () => {
  const player = new TrailerFixture();
  await player.start();
  player.event('start-file', { playlist_entry_id: 1 });
  player.controller.handleProperty('duration', 130);
  player.event('file-loaded');
  player.controller.handleProperty('time-pos', 130);
  player.event('playback-restart');
  await settle();
  assert.equal(player.loads.length, 2);
  player.controller.dispose();
});

test('normal playback and user seeks to the end are left alone', async () => {
  const player = new TrailerFixture();
  await player.start();
  player.becomeReady();
  player.advance(10_000);
  player.controller.handleProperty('time-pos', 10);
  await player.controller.seek(130);
  player.controller.handleProperty('time-pos', 130);
  await settle();
  assert.equal(player.loads.length, 1);
  assert.deepEqual(player.seeks, [130]);
  assert.equal(player.state()?.status, 'ready');
  player.controller.dispose();
});

test('closing during preparation cancels the load and restores the original episode once', async () => {
  const player = new TrailerFixture();
  const gate = Promise.withResolvers<void>();
  player.driver.prepare = () => gate.promise;
  const opening = player.start();
  await settle();
  const closing = player.controller.close();
  assert.equal(player.state()?.status, 'closing');
  gate.resolve();
  await Promise.all([opening, closing]);
  assert.deepEqual(player.loads, []);
  assert.deepEqual(player.closed, [false]);
  assert.equal(player.controller.active, false);
});

test('the last pending request wins without restarting the current search', async () => {
  const player = new TrailerFixture();
  await player.start();
  await player.controller.start({ ...OTHER, url: 'intermediate' }, 55, true);
  await player.controller.start(OTHER, 55, true);
  assert.deepEqual(player.loads, [REQUEST.url]);
  player.becomeReady();
  await settle();
  assert.deepEqual(player.loads, [REQUEST.url, OTHER.url]);
  assert.equal(player.state()?.volume, 80);
  assert.equal(player.state()?.muted, false);
  await player.controller.close();
  assert.deepEqual(player.closed, [true]);
});

test('a late end event from a replaced playlist entry cannot stop the next trailer', async () => {
  const player = new TrailerFixture();
  await player.start();
  player.becomeReady();
  await player.controller.start(OTHER, 45, false);
  player.event('end-file', { reason: 'error', playlist_entry_id: 99 });
  assert.equal(player.state()?.status, 'searching');
  player.becomeReady();
  player.event('end-file', { reason: 'error', playlist_entry_id: 1 });
  assert.equal(player.state()?.status, 'ready');
  assert.equal(player.state()?.url, OTHER.url);
  await player.controller.close();
});

test('the same request resumes a paused trailer without reloading it', async () => {
  const player = new TrailerFixture();
  await player.start();
  player.becomeReady();
  await player.controller.pause();
  assert.ok(player.state()?.paused);
  await player.start();
  assert.equal(player.state()?.paused, false);
  assert.equal(player.pauses.at(-1), false);
  assert.deepEqual(player.loads, [REQUEST.url]);
  await player.controller.close();
});

test('a failed search advances to a waiting trailer before reporting an error', async () => {
  const player = new TrailerFixture();
  await player.start();
  await player.controller.start(OTHER, 55, true);
  player.event('start-file', { playlist_entry_id: 1 });
  player.event('end-file', { playlist_entry_id: 1, reason: 'error' });
  await settle();
  assert.deepEqual(player.loads, [REQUEST.url, OTHER.url]);
  assert.equal(player.state()?.status, 'searching');
  assert.deepEqual(player.aborted, []);
  await player.controller.close();
});

test('a timeout aborts only the active search and close clears the timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const player = new TrailerFixture();
  await player.start();
  t.mock.timers.tick(30_000);
  await settle();
  assert.deepEqual(player.aborted, [true]);
  assert.match(player.state()?.error ?? '', /timed out/);
  await player.start();
  await player.controller.close();
  t.mock.timers.tick(30_000);
  assert.deepEqual(player.aborted, [true]);
  assert.equal(player.state(), null);
});

test('a teardown failure keeps an actionable error and allows a second close', async () => {
  const player = new TrailerFixture();
  await player.start();
  const teardown = player.driver.teardown;
  player.driver.teardown = async () => { throw new Error('device lost'); };
  await player.controller.close();
  assert.deepEqual(player.errors, ['device lost']);
  assert.match(player.state()?.error ?? '', /could not be closed safely: device lost/);
  player.driver.teardown = teardown;
  await player.controller.close();
  assert.equal(player.state(), null);
});

test('a prepare failure aborts before replacing the episode', async () => {
  const player = new TrailerFixture();
  player.driver.prepare = async () => { throw new Error('resolver missing'); };
  await player.start();
  assert.deepEqual(player.aborted, [false]);
  assert.deepEqual(player.loads, []);
  assert.equal(player.state()?.error, 'resolver missing');
  await player.controller.close();
});
