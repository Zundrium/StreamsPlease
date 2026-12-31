import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { SINTEL_MAGNET } from '$lib/backend/preview/torrent';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import { trailerRequest } from '$lib/player/trailers/request';
import { playback, STREAM_URL } from './playback-fixture.svelte.ts';
import { REQUEST } from './trailer-fixture.ts';

const resolvedPath = 'https://www.youtube.com/watch?v=example';

test('a late stream URL cannot reload an episode while mpv is stopping', async t => {
  const { engine, url, loads } = playback(t);
  const gate = Promise.withResolvers<void>();
  engine.mpv.commands.stop = () => gate.promise;
  await engine.torrents.start(SINTEL_MAGNET);
  await settle();
  assert.equal(engine.operations.size, 1);
  const stopping = engine.torrents.stop();
  await settle();
  url.resolve(STREAM_URL);
  await settle();
  gate.resolve();
  await stopping;
  assert.deepEqual(loads, []);
});

function switchSubtitles({ engine }: ReturnType<typeof playback>) {
  const gate = Promise.withResolvers<void>();
  engine.mpv.commands.selectTrack = () => gate.promise;
  engine.tracks = [{ id: 1, type: 'sub', selected: true }];
  return { gate, change: engine.selectTrack('sid', 'no') };
}

test('a rejected track change cannot overwrite a newer track observation', async t => {
  const fixture = playback(t);
  const { engine } = fixture;
  const { gate, change } = switchSubtitles(fixture);
  assert.equal(engine.tracks[0].selected, false);
  await settle();
  engine.tracks = [{ id: 2, type: 'audio', selected: true }];
  gate.reject(new Error('previous file'));
  await change;
  assert.equal(engine.tracks[0].id, 2);
  assert.equal(engine.error, '');
});

test('a failed track change rolls back the current optimistic selection', async t => {
  const { engine } = playback(t);
  engine.mpv.commands.selectTrack = async () => { throw new Error('unavailable'); };
  engine.tracks = [{ id: 1, type: 'sub', selected: true }];
  await engine.selectTrack('sid', 'no');
  assert.equal(engine.tracks[0].selected, true);
  assert.match(engine.error, /unavailable/);
});

test('opening the same trailer after closing it accepts the same resolved path', async t => {
  const fixture = playback(t);
  const { trailers } = fixture;
  await trailers.play(REQUEST);
  fixture.ready(1, resolvedPath);
  assert.ok(trailers.ready);
  await trailers.close();
  await trailers.play(REQUEST);
  assert.equal(trailers.ready, false);
  fixture.ready(2, resolvedPath);
  assert.ok(trailers.ready);
  await trailers.close();
});

test('switching directly between trailers still ignores the outgoing path', async t => {
  const fixture = playback(t);
  const { trailers } = fixture;
  await trailers.play(REQUEST);
  fixture.ready(1, resolvedPath);
  await trailers.play(trailerRequest('Another show'));
  fixture.stopped(1);
  fixture.ready(2, resolvedPath);
  assert.equal(trailers.ready, false);
  fixture.path('https://www.youtube.com/watch?v=other');
  assert.ok(trailers.ready);
  await trailers.close();
});

test('removing the paused episode leaves the trailer playing and skips restoration on close', async t => {
  const fixture = playback(t);
  const { engine, trailers, loads } = fixture;
  await fixture.pausedEpisode();
  await trailers.play(REQUEST);
  fixture.ready(1, resolvedPath);
  const stop = t.mock.method(engine.mpv.commands, 'stop');
  await engine.torrents.stop();
  assert.equal(stop.mock.callCount(), 0);
  assert.ok(trailers.ready);
  await trailers.close();
  assert.equal(stop.mock.callCount(), 1);
  assert.deepEqual(loads.slice(1), [REQUEST.url]);
});

test('cancelling during a failed track switch keeps the last confirmed selection', async t => {
  const fixture = playback(t);
  const { engine, trailers, loads } = fixture;
  await fixture.pausedEpisode();
  const { gate, change } = switchSubtitles(fixture);
  const opening = trailers.play(REQUEST);
  await settle();
  const closing = trailers.close();
  gate.reject(new Error('unavailable'));
  await Promise.all([change, opening, closing]);
  assert.equal(engine.tracks[0].selected, true);
  assert.equal(loads.length, 1);
});

const bytes = (file_bytes: number) => ({
  state: 'live', file_bytes, progress_bytes: file_bytes, finished: false, piece_count: 0, piece_ranges: [], live: null
});

async function startAt(t: TestContext, enoughAfterMs: number) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000 });
  const fixture = playback(t);
  let reads = 0;
  fixture.status = () => {
    reads += 1;
    return bytes(Date.now() - 1_000 >= enoughAfterMs ? 2 ** 20 : 0);
  };
  fixture.url.resolve(STREAM_URL);
  await fixture.engine.torrents.start(SINTEL_MAGNET);
  await settle();
  return { ...fixture, engine: fixture.engine, reads: () => reads };
}

async function advance(t: TestContext, milliseconds: number) {
  for (let elapsed = 0; elapsed < milliseconds; elapsed += 50) {
    t.mock.timers.tick(50);
    await settle();
  }
}

test('an episode opens within one short poll of its first megabyte and then polls each second', async t => {
  const { engine, loads, reads } = await startAt(t, 200);
  assert.deepEqual(loads, []);
  await advance(t, 300);
  assert.equal(loads.length, 1);
  const before = reads();
  engine.stream.fileStarted();
  engine.stream.markReady();
  await advance(t, 2_000);
  assert.equal(reads() - before, 2);
});

test('a status that arrives after the episode was replaced cannot open it', async t => {
  const fixture = playback(t);
  const { engine, loads, url } = fixture;
  const late = Promise.withResolvers<unknown>();
  fixture.status = () => late.promise;
  url.resolve(STREAM_URL);
  await engine.torrents.start(SINTEL_MAGNET);
  await settle();
  await engine.torrents.stop();
  late.resolve(bytes(2 ** 20));
  await settle();
  assert.equal(engine.stats, null);
  assert.deepEqual(loads, []);
});

test('the player starts initializing while the torrent is still being added', async t => {
  const { engine } = playback(t);
  await settle();
  const ensure = t.mock.method(engine.mpv, 'ensure', async () => { throw new Error('unavailable'); });
  const adding = Promise.withResolvers<{ status: 'superseded' }>();
  t.mock.method(engine.torrents, 'start', () => adding.promise);
  const starting = engine.start({ magnet: SINTEL_MAGNET, episode: '1' } as EpisodePlaybackRequest, 0);
  assert.equal(ensure.mock.callCount(), 1);
  adding.resolve({ status: 'superseded' });
  assert.equal(await starting, false);
  assert.equal(engine.error, '');
});
