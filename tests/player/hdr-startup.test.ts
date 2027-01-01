import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import test from 'node:test';
import { HdrDisplay } from '$lib/settings/hdr.svelte';
import { hdrSession, preferred, standard } from './hdr-fixture.svelte.ts';

test('slow HDR startup has one two-minute budget across polling and retries, preserving pause and resume', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  await advance(90_000);
  await fixture.session.retry();
  await advance(29_999);
  assert.equal(fixture.starts.length, 1);
  await advance(1);
  assert.equal(fixture.released, 1);
  assert.equal(fixture.session.playing?.magnet, standard.magnet);
  assert.deepEqual(fixture.starts.map(({ startAt, paused }) => [startAt, paused]), [[42, true], [42, true]]);
  await advance(240_000);
  assert.equal(fixture.starts.length, 2);
  assert.equal(fixture.notices.length, 1);
});

test('no live peers gives discovery a short grace period before trying standard', async t => {
  const { fixture, advance } = hdrSession(t);
  fixture.peers = 0;
  fixture.bytes = 0;
  await fixture.open();
  await advance(11_999);
  assert.equal(fixture.starts.length, 1);
  await advance(1);
  assert.equal(fixture.session.playing?.magnet, standard.magnet);
});

test('a late peer or cached bytes prevents a premature switch', async t => {
  const { fixture, advance } = hdrSession(t);
  fixture.peers = 0;
  fixture.bytes = 0;
  await fixture.open();
  fixture.peers = 1;
  await advance(2_000);
  await advance(11_000);
  fixture.peers = 0;
  fixture.bytes = 123;
  await advance(1_000);
  await advance(15_000);
  assert.equal(fixture.starts.length, 1);
});

test('the first frame cancels fallback permanently even if the torrent keeps downloading and buffers later', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  const { engine } = fixture.player;
  engine.frameShown = true;
  engine.phase = 'ready';
  await settle();
  engine.phase = 'buffering';
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.session.tryingHdr, false);
});

test('a terminal HDR error starts the standard release immediately', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  fixture.player.engine.fail('No peers could supply the file list');
  await settle();
  await advance(1);
  assert.equal(fixture.session.playing?.magnet, standard.magnet);
  assert.equal(fixture.released, 1);
});

test('a display change between choosing and opening a release bypasses HDR', async t => {
  const { fixture } = hdrSession(t);
  fixture.preferences.hdrFormats = async () => [];
  await fixture.open();
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.starts[0].episode.magnet, standard.magnet);
});

test('superseding a pending display check cannot replace a newer episode', async t => {
  const { fixture, advance } = hdrSession(t);
  const check = Promise.withResolvers<'hdr10'[]>();
  fixture.preferences.hdrFormats = () => check.promise;
  const first = fixture.open();
  await settle();
  await fixture.open({ ...preferred, ...standard, hdr: false, episode: '02' });
  check.resolve(['hdr10']);
  await first;
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.session.playing?.episode, '02');
});

test('stopping an HDR attempt releases the stream and cancels pending fallback', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  await fixture.session.stop();
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.released, 1);
});

test('closing the app during display detection never opens a torrent', async t => {
  const { fixture, advance } = hdrSession(t);
  const check = Promise.withResolvers<'hdr10'[]>();
  fixture.preferences.hdrFormats = () => check.promise;
  const first = fixture.open();
  await settle();
  fixture.session.dispose();
  check.resolve(['hdr10']);
  await first;
  await advance(120_000);
  assert.equal(fixture.starts.length, 0);
});

test('a late HDR metadata response is released before starting the standard torrent', async t => {
  const { fixture, advance } = hdrSession(t);
  const gate = Promise.withResolvers<void>();
  const invoke = fixture.player.invoke;
  fixture.player.invoke = name => name === 'add_magnet' ? gate.promise.then(() => invoke(name)) : invoke(name);
  const first = fixture.open();
  await settle();
  await advance(120_000);
  gate.resolve();
  await first;
  assert.equal(fixture.released, 1);
  assert.equal(fixture.session.playing?.magnet, standard.magnet);
});

test('leaving the player never forces navigation back to a delayed release', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  fixture.view = 'library';
  await settle();
  await advance(180_000);
  assert.equal(fixture.view, 'library');
  assert.equal(fixture.starts.length, 1);
});

test('a manual switch and automatic timeout cannot both replace a release', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  await advance(119_999);
  fixture.session.switchToStandard();
  await advance(1);
  assert.equal(fixture.starts.length, 2);
  assert.equal(fixture.session.playing?.magnet, standard.magnet);
  assert.deepEqual(fixture.notices, []);
});

test('only the room host switches the whole room, with no independent guest or local start', async t => {
  const { fixture, advance } = hdrSession(t);
  fixture.room.role = 'host';
  await fixture.open();
  await advance(120_000);
  assert.deepEqual(fixture.loads.map(media => media.magnet), [standard.magnet]);
  fixture.room.role = 'guest';
  await fixture.open();
  await advance(120_000);
  assert.equal(fixture.loads.length, 1);
  assert.equal(fixture.starts.length, 2);
});

test('without a backup the player leaves normal retry controls intact', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open({ ...preferred, alternates: undefined });
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.session.tryingHdr, false);
});

test('concurrent display checks share a request, recheck after failure and ignore a late reply', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = Promise.withResolvers<'hdr10'[]>();
  let calls = 0;
  const display = new HdrDisplay(async () => ++calls === 1 ? late.promise : []);
  const first = Promise.all([display.refresh(), display.refresh()]);
  t.mock.timers.tick(2_000);
  await first;
  assert.equal(display.formats, null);
  await display.refresh();
  late.resolve(['hdr10']);
  await settle();
  assert.equal(calls, 2);
  assert.deepEqual(display.formats, []);
});
