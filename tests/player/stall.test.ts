import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { SINTEL_MAGNET } from '$lib/backend/preview/torrent';
import { StallDetector } from '$lib/player/streaming/stall';
import type { TorrentStats } from '$lib/torrent/types';
import { playback, STREAM_URL } from './playback-fixture.svelte.ts';

const MB = 2 ** 20;
const MPV_ERROR = {
  event: 'end-file', reason: 'error', playlist_entry_id: 1,
  error: -13, playlist_insert_id: 0, playlist_insert_num_entries: 0
} as const;

function stats(fetched_bytes: number, patch: Partial<TorrentStats> = {}): TorrentStats {
  const live = { download_speed: { mbps: 0 }, peers: 0, seen_peers: 1, connecting_peers: 0, fetched_bytes };
  return {
    state: 'live', file_bytes: 2 * MB, progress_bytes: 2 * MB, finished: false,
    piece_count: 0, piece_ranges: [], live, ...patch
  };
}

function detector(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const stall = new StallDetector();
  return (seconds: number, next: TorrentStats, buffering = true) => {
    t.mock.timers.setTime(1_000 + seconds * 1_000);
    return stall.shouldReconnect(next, buffering);
  };
}

test('a stall reconnects after 20 seconds and then once per minute', t => {
  const at = detector(t);
  const due = Array.from({ length: 150 }, (_, second) => second).filter(second => at(second, stats(0)));
  assert.deepEqual(due, [20, 80, 140]);
});

test('received data restarts the wait, also when the engine counts from zero again', t => {
  const at = detector(t);
  assert.equal(at(19, stats(MB)), false);
  assert.equal(at(38, stats(MB)), false);
  assert.ok(at(39, stats(MB)));
  assert.equal(at(40, stats(0, { state: 'paused', live: null })), false);
  assert.equal(at(70, stats(0)), false);
  assert.equal(at(75, stats(10)), false);
  assert.equal(at(94, stats(10)), false);
  assert.ok(at(95, stats(10)));
});

test('only an unfinished live download that holds up playback reconnects', t => {
  const at = detector(t);
  assert.equal(at(30, stats(0), false), false);
  assert.equal(at(30, stats(0, { finished: true })), false);
  assert.equal(at(30, stats(0, { state: 'paused' })), false);
  assert.equal(at(30, stats(0, { state: 'error' })), false);
  assert.ok(at(30, stats(0)));
});

test('checking saved files does not count as a stall', t => {
  const at = detector(t);
  assert.equal(at(100, stats(0, { state: 'initializing', live: null })), false);
  assert.equal(at(119, stats(0)), false);
  assert.ok(at(120, stats(0)));
});

async function advance(t: TestContext, seconds: number) {
  for (let elapsed = 0; elapsed < seconds; elapsed++) {
    t.mock.timers.tick(1_000);
    await settle();
  }
}

async function stalled(t: TestContext, solo = true) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000 });
  const fixture = playback(t);
  fixture.status = () => stats(MB);
  await fixture.pausedEpisode();
  const { engine } = fixture;
  engine['bindings'].solo = () => solo;
  engine.stream.markReady();
  assert.ok(engine.frameShown);
  engine.stream.cacheStateChanged(true, true);
  return fixture;
}

for (const solo of [true, false]) test(`a stall keeps its position and resumes ${solo ? 'alone' : 'in a room'}`, async t => {
  const fixture = await stalled(t, solo);
  const { engine } = fixture;
  await advance(t, 300);
  assert.deepEqual([engine.phase, engine.error, engine.time], ['buffering', '', 23]);
  assert.equal(fixture.loads.length, 1);
  assert.equal(fixture.reconnects, 5);
  engine.stream.cacheStateChanged(false, true);
  assert.equal(engine.phase, 'ready');
});

test('a stall reopens the episode when a VPN switch moved the local stream', async t => {
  const fixture = await stalled(t);
  const { invoke } = fixture;
  const moved = STREAM_URL.replace('42420', '42421');
  fixture.invoke = async command => command === 'stream_url' ? moved : invoke(command);
  await advance(t, 20);
  assert.equal(fixture.loads.length, 2);
  assert.ok(fixture.loads[1].startsWith(moved));
  assert.equal(fixture.engine.error, '');
});

test('stopping or disposing the episode cancels the reconnect', async t => {
  const fixture = await stalled(t);
  await advance(t, 10);
  fixture.engine.dispose();
  await advance(t, 120);
  assert.equal(fixture.reconnects, 0);
});

test('a new episode starts its own wait', async t => {
  const fixture = await stalled(t);
  await advance(t, 15);
  await fixture.engine.torrents.start(SINTEL_MAGNET);
  await advance(t, 1);
  fixture.engine.stream.cacheStateChanged(true, true);
  await advance(t, 14);
  assert.equal(fixture.reconnects, 0);
  await advance(t, 10);
  assert.equal(fixture.reconnects, 1);
});

test('mpv errors and a stuck player with all data still fail', async t => {
  const fixture = await stalled(t);
  const { engine } = fixture;
  fixture.status = () => stats(MB, { finished: true });
  await advance(t, 41);
  assert.equal(fixture.loads.length, 2);
  for (let failure = 0; failure < 3; failure++) engine['onEvent'](MPV_ERROR);
  assert.equal(engine.phase, 'error');
  assert.match(engine.error, /mpv could not open/);
});

test('a torrent error during a stall still ends playback', async t => {
  const fixture = await stalled(t);
  fixture.status = () => stats(0, { state: 'error', error: 'disk full', live: null });
  await advance(t, 2);
  assert.equal(fixture.engine.phase, 'error');
  assert.match(fixture.engine.error, /disk full/);
});
