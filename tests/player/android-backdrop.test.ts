import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import test from 'node:test';
import { androidFixture } from './android-hdr.svelte.ts';

test('the Android player uncovers the video only after its black backdrop is in place', async t => {
  const player = androidFixture(t);
  player.visible = true;
  await Promise.resolve();
  assert.equal(player.layout.backdrop, false);
  await settle();
  assert.deepEqual(player.backdrops(), [true]);
  assert.equal(player.layout.backdrop, true);
});

test('Android keeps the black backdrop until the next page is painted', async t => {
  const player = androidFixture(t);
  player.visible = true;
  await settle();
  player.visible = false;
  await settle();
  player.paint();
  assert.deepEqual(player.backdrops(), [true]);
  player.paint();
  assert.deepEqual(player.backdrops(), [true, false]);
});

test('reopening the Android player cancels the pending page backdrop', async t => {
  const player = androidFixture(t);
  player.visible = true;
  await settle();
  player.visible = false;
  await settle();
  player.visible = true;
  await settle();
  player.paint();
  player.paint();
  assert.ok(!player.backdrops().includes(false));
  assert.equal(player.layout.backdrop, true);
});

test('a rejected backdrop call still uncovers the Android video', async t => {
  const player = androidFixture(t);
  player.backdropReply = Promise.reject(new Error('unavailable'));
  player.visible = true;
  await settle();
  assert.equal(player.layout.backdrop, true);
});

test('an unanswered backdrop call uncovers the Android video after a short wait', async t => {
  const player = androidFixture(t);
  player.backdropReply = new Promise(() => undefined);
  player.visible = true;
  await settle();
  assert.equal(player.layout.backdrop, false);
  t.mock.timers.tick(250);
  assert.equal(player.layout.backdrop, true);
});

test('a late backdrop answer does not uncover a closed Android player', async t => {
  const player = androidFixture(t);
  const reply = Promise.withResolvers<void>();
  player.backdropReply = reply.promise;
  player.visible = true;
  await settle();
  player.visible = false;
  await settle();
  reply.resolve();
  await settle();
  assert.equal(player.layout.backdrop, false);
});
