import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import test from 'node:test';
import { START_BYTES } from '$lib/player/streaming/lifecycle';
import { HdrDisplay } from '$lib/settings/hdr.svelte';
import { hdrSession, preferred, standard } from './hdr-fixture.svelte.ts';
import { STREAM_URL } from './playback-fixture.svelte.ts';

const nextHdr = {
  magnet: 'magnet:?xt=urn:btih:' + 'c'.repeat(40), quality: '2160', releaseTitle: 'Example.HDR10', hdr: true, seeders: 3
};

function checkingFiles() {
  return {
    state: 'initializing', file_bytes: null, progress_bytes: 4 * START_BYTES,
    finished: false, piece_count: 0, piece_ranges: [], live: null
  };
}

test('a long file check preserves HDR and the first attempt until verified video arrives', async t => {
  const { fixture, advance } = hdrSession(t);
  const scan = t.mock.method(fixture.player, 'status', checkingFiles);
  const open = t.mock.method(fixture.player.engine, 'streamUrl', async () => { throw new Error('Still initializing'); });
  await fixture.open();
  for (let second = 0; second < 15; second++) await advance(1000);
  assert.equal(open.mock.callCount(), 0);
  assert.equal(fixture.session.shown?.magnet, preferred.magnet);
  scan.mock.restore();
  open.mock.restore();
  fixture.player.url.resolve(STREAM_URL);
  fixture.bytes = START_BYTES;
  await advance(150);
  assert.equal(fixture.player.loads.length, 1);
});

test('switches HDR once per click, then standard, preserving pause, position and the remaining choices', async t => {
  const { fixture } = hdrSession(t);
  const extra = { ...standard, magnet: 'magnet:?xt=urn:btih:' + 'd'.repeat(40), seeders: 9 };
  await fixture.open({ ...preferred, alternates: [nextHdr, standard, extra] });
  fixture.session.tryAnotherRelease();
  fixture.session.tryAnotherRelease();
  await settle();
  assert.equal(fixture.session.shown?.magnet, nextHdr.magnet);
  assert.equal(fixture.session.alternate?.magnet, undefined);
  fixture.session.switchToStandard();
  await settle();
  assert.equal(fixture.session.shown?.magnet, standard.magnet);
  assert.equal(fixture.session.alternate?.magnet, extra.magnet);
  assert.deepEqual(fixture.starts.map(({ startAt, paused }) => [startAt, paused]), [[42, true], [42, true], [42, true]]);
});

test('a provider duplicate and a dead HDR copy are skipped while the standard option stays available', async t => {
  const { fixture } = hdrSession(t);
  const duplicate = { ...preferred, magnet: preferred.magnet + '&tr=other' };
  await fixture.open({ ...preferred, alternates: [duplicate, { ...nextHdr, seeders: 0 }, standard] });
  assert.equal(fixture.session.alternate, undefined);
  assert.equal(fixture.session.standard?.magnet, standard.magnet);
  fixture.room.role = 'guest';
  assert.equal(fixture.session.standard, undefined);
  assert.equal(fixture.session.loadingSolo, false);
});

test('a standard release with no listed seeders stays available as the last manual choice', async t => {
  const { fixture } = hdrSession(t);
  const last = { ...standard, magnet: 'magnet:?xt=urn:btih:' + 'd'.repeat(40), seeders: 0 };
  await fixture.open({ ...preferred, hdr: false, alternates: [last, standard] });
  assert.equal(fixture.session.alternate?.magnet, standard.magnet);
  fixture.session.tryAnotherRelease();
  await settle();
  assert.equal(fixture.session.alternate?.magnet, last.magnet);
  assert.equal(fixture.session.alternate?.seeders, 0);
});

test('data received before the first verified piece keeps HDR even after several minutes', async t => {
  const { fixture, advance } = hdrSession(t);
  fixture.peers = 0;
  fixture.bytes = 0;
  fixture.received = 64_000;
  await fixture.open();
  await advance(300_000);
  assert.equal(fixture.starts.length, 1);
});

test('slow HDR startup stays on the same release through polling and retries until a manual switch', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  await advance(90_000);
  await fixture.session.retry();
  await advance(600_000);
  assert.equal(fixture.released, 0);
  assert.equal(fixture.session.standard?.magnet, standard.magnet);
  fixture.session.switchToStandard();
  await settle();
  assert.equal(fixture.released, 1);
  assert.equal(fixture.session.playing?.magnet, standard.magnet);
  assert.deepEqual(fixture.starts.map(({ startAt, paused }) => [startAt, paused]), [[42, true], [42, true]]);
  assert.deepEqual(fixture.notices, []);
});

test('a slow file check followed by zero live peers never abandons HDR', async t => {
  const { fixture, advance } = hdrSession(t);
  const scan = t.mock.method(fixture.player, 'status', checkingFiles);
  fixture.peers = 0;
  fixture.bytes = 0;
  await fixture.open();
  await advance(15_000);
  scan.mock.restore();
  await advance(150);
  await advance(12_001);
  await advance(240_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.released, 0);
  assert.equal(fixture.session.playing?.magnet, preferred.magnet);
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

test('playing HDR stays selected when it buffers later', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  const { engine } = fixture.player;
  engine.frameShown = true;
  engine.phase = 'ready';
  await settle();
  engine.phase = 'buffering';
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.session.loadingSolo, false);
});

test('a startup error leaves HDR selected with standard still available on request', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  fixture.player.engine.fail('No peers could supply the file list');
  await settle();
  await advance(180_000);
  assert.equal(fixture.session.shown?.magnet, preferred.magnet);
  assert.equal(fixture.released, 0);
  assert.equal(fixture.player.engine.phase, 'error');
  fixture.session.switchToStandard();
  fixture.session.switchToStandard();
  await settle();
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

test('stopping an HDR attempt releases the stream and ignores late switch requests', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open();
  await fixture.session.stop();
  fixture.session.switchToStandard();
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

test('a late HDR metadata response is released only after the viewer changes release', async t => {
  const { fixture, advance } = hdrSession(t);
  const gate = Promise.withResolvers<void>();
  const invoke = fixture.player.invoke;
  fixture.player.invoke = name => name === 'add_magnet' ? gate.promise.then(() => invoke(name)) : invoke(name);
  const first = fixture.open();
  await settle();
  await advance(120_000);
  assert.equal(fixture.starts.length, 1);
  fixture.session.switchToStandard();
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

test('choosing another HDR release remains explicit after a change in display preference', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open({ ...preferred, alternates: [nextHdr, standard] });
  fixture.preferences.hdrFormats = async () => [];
  fixture.preferences.preferHdr = false;
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  fixture.session.tryAnotherRelease();
  await settle();
  assert.equal(fixture.starts.length, 2);
  assert.equal(fixture.session.playing?.magnet, nextHdr.magnet);
  assert.deepEqual(fixture.notices, []);
});

test('the room stays on HDR until the host chooses a replacement', async t => {
  const { fixture, advance } = hdrSession(t);
  fixture.room.role = 'host';
  await fixture.open();
  await advance(240_000);
  assert.equal(fixture.loads.length, 0);
  fixture.session.switchToStandard();
  assert.deepEqual(fixture.loads.map(media => media.magnet), [standard.magnet]);
  fixture.room.role = 'guest';
  fixture.session.switchToStandard();
  await advance(120_000);
  assert.equal(fixture.loads.length, 1);
  assert.equal(fixture.starts.length, 1);
});

test('without a backup the player leaves normal retry controls intact', async t => {
  const { fixture, advance } = hdrSession(t);
  await fixture.open({ ...preferred, alternates: undefined });
  await advance(180_000);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.session.standard, undefined);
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
