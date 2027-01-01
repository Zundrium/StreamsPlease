import assert from 'node:assert/strict';
import test from 'node:test';
import { sameStats, StreamLifecycle, selectedFileProgress } from '$lib/player/streaming/lifecycle';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';
import type { Phase } from '$lib/player/types';

const MB = 1024 * 1024;
const torrent: CurrentTorrent = {
  id: 7,
  fileId: 1,
  details: { info_hash: 'x', output_folder: '' },
  video: { name: 'a.mkv', components: ['a.mkv'], length: 100 * MB, included: true }
};

function statsWith(fileBytes: number, patch: Partial<TorrentStats> = {}): TorrentStats {
  return {
    state: 'live', file_bytes: fileBytes, progress_bytes: fileBytes,
    piece_count: 100, piece_ranges: [], finished: false, ...patch
  };
}

const streamOptions = { minStartBytes: MB, retryDelayMs: 5_000, maxFailures: 3, watchdogMs: 20_000 };

function lifecycle(waitForData?: () => boolean) {
  let phase: Phase = 'buffering';
  let error = '';
  const transitions: string[] = [];
  const stream = new StreamLifecycle({
    ...streamOptions, waitForData,
    phase: () => phase,
    onPhase: (next, message) => {
      phase = next;
      if (message !== undefined) error = message;
      transitions.push(next);
    }
  });
  return { stream, transitions, state: () => ({ phase, error }) };
}

test('the startup watchdog keeps the same solo attempt alive until data arrives', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { stream, state } = lifecycle(() => true);
  stream.begin(torrent);
  stream.updateStats(statsWith(MB));
  const attempt = stream.claimAttempt()!;
  stream.fileStarted();
  t.mock.timers.tick(180_000);
  assert.ok(stream.isCurrent(attempt));
  assert.equal(state().phase, 'buffering');
  stream.cacheStateChanged(false, true);
  assert.equal(state().phase, 'ready');
});

test('selected file progress falls back to overall progress', () => {
  assert.equal(selectedFileProgress(statsWith(5)), 5);
  assert.equal(selectedFileProgress({ ...statsWith(5), file_bytes: null }), 5);
  assert.equal(selectedFileProgress(null), 0);
});

test('a status snapshot counts as unchanged only when every shown value matches', () => {
  assert.ok(sameStats(statsWith(5, { piece_ranges: [0, 2] }), statsWith(5, { piece_ranges: [0, 2] })));
  assert.ok(!sameStats(statsWith(5, { piece_ranges: [0, 2] }), statsWith(5, { piece_ranges: [0, 3] })));
  assert.ok(!sameStats(null, statsWith(5)));
});

test('only a stream without an attempt or failure is awaiting its first attempt', () => {
  const { stream } = lifecycle();
  assert.equal(stream.awaitingFirstAttempt, false);
  stream.begin(torrent);
  assert.equal(stream.awaitingFirstAttempt, true);
  stream.updateStats(statsWith(MB));
  stream.claimAttempt();
  assert.equal(stream.awaitingFirstAttempt, false);
  stream.fail('unavailable');
  assert.equal(stream.awaitingFirstAttempt, false);
});

test('an attempt is claimed only once enough of the selected file is downloaded', () => {
  const { stream } = lifecycle();
  stream.begin(torrent);
  assert.equal(stream.claimAttempt(), null);
  stream.updateStats(statsWith(MB / 2));
  assert.equal(stream.claimAttempt(), null);
  stream.updateStats(statsWith(MB));
  const attempt = stream.claimAttempt();
  assert.ok(attempt !== null && stream.isCurrent(attempt));
  assert.equal(stream.claimAttempt(), null);
});

test('neither automatic nor manual attempts can open a torrent while files are being checked', () => {
  const { stream } = lifecycle();
  stream.begin(torrent);
  stream.updateStats(statsWith(4 * MB, { state: 'initializing', file_bytes: null }));
  assert.equal(stream.claimAttempt(), null);
  assert.equal(stream.claimRetry(), null);
  assert.ok(stream.awaitingFirstAttempt);
  stream.updateStats(statsWith(MB, { state: 'paused', finished: true }));
  assert.notEqual(stream.claimAttempt(), null);
});

test('finished torrents can start immediately while errored torrents never do', () => {
  const { stream } = lifecycle();
  stream.begin(torrent);
  stream.updateStats(statsWith(0, { state: 'error' }));
  assert.equal(stream.claimAttempt(), null);
  stream.updateStats(statsWith(0, { finished: true }));
  assert.notEqual(stream.claimAttempt(), null);
});

function bufferedStream() {
  const player = lifecycle();
  player.stream.begin(torrent);
  player.stream.updateStats(statsWith(MB));
  return player;
}

test('failures invalidate the attempt and back off before another attempt', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { stream, state } = bufferedStream();
  const first = stream.claimAttempt()!;
  stream.fail('no data', first);
  assert.ok(!stream.isCurrent(first));
  assert.deepEqual(state(), { phase: 'buffering', error: '' });
  assert.equal(stream.claimAttempt(), null);
  t.mock.timers.tick(5_000);
  stream.fail('stale', first);
  assert.notEqual(stream.claimAttempt(), null);
});

test('a stream gives up after the configured failure budget', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { stream, state } = bufferedStream();
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = stream.claimAttempt();
    assert.ok(current !== null);
    stream.fail('no data', current);
    t.mock.timers.tick(5_000);
  }
  assert.deepEqual(state(), { phase: 'error', error: 'no data The local stream was attempted 3 times.' });
  t.mock.timers.tick(60_000);
  assert.equal(stream.claimAttempt(), null);
});

test('reaching playback resets the failure budget', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { stream, state } = bufferedStream();
  stream.fail('ignored without a started stream', stream.claimAttempt()!);
  t.mock.timers.tick(5_000);
  stream.claimAttempt();
  stream.markReady();
  assert.deepEqual(state(), { phase: 'ready', error: '' });
});

test('the watchdog fails a stream that stays paused for cache', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { stream, state } = bufferedStream();
  stream.claimAttempt();
  stream.cacheStateChanged(true, true);
  t.mock.timers.tick(19_999);
  assert.equal(state().phase, 'buffering');
  t.mock.timers.tick(1);
  assert.equal(state().error, '');
  assert.equal(stream.claimAttempt(), null);
  t.mock.timers.tick(5_000);
  assert.notEqual(stream.claimAttempt(), null);
});

test('cache recovery and observed progress mark the stream ready unless still paused', () => {
  const { stream, state, transitions } = bufferedStream();
  stream.claimAttempt();
  stream.fileStarted();
  stream.progressObserved();
  assert.equal(state().phase, 'buffering');
  stream.cacheStateChanged(false, false);
  assert.equal(state().phase, 'buffering');
  stream.progressObserved();
  assert.equal(state().phase, 'ready');
  stream.cacheStateChanged(true, true);
  stream.cacheStateChanged(false, true);
  assert.deepEqual(transitions.slice(-2), ['buffering', 'ready']);
  stream.dispose();
});

test('suspending or replacing the torrent invalidates in-flight attempts', () => {
  const { stream } = bufferedStream();
  const attempt = stream.claimAttempt()!;
  stream.suspend();
  assert.ok(!stream.isCurrent(attempt));
  stream.begin(null);
  assert.equal(stream.torrent, null);
  assert.equal(stream.stats, null);
  stream.markReady();
});

test('a manual retry restarts the budget and claims only with buffered data', () => {
  const { stream } = lifecycle();
  stream.begin(torrent);
  stream.restart();
  assert.equal(stream.claimRetry(), null);
  const live = { download_speed: { mbps: 1 }, peers: 4, seen_peers: 8, connecting_peers: 1, fetched_bytes: MB };
  stream.updateStats(statsWith(MB, { live }));
  assert.equal(stream.livePeers, 4);
  assert.notEqual(stream.claimRetry(), null);
});

test('disposing the stream invalidates active loads and ignores late file events', () => {
  const { stream, transitions } = bufferedStream();
  const attempt = stream.claimAttempt()!;
  stream.dispose();
  const before = [...transitions];
  stream.fileStarted();
  stream.progressObserved();
  stream.fail('late', attempt);
  assert.equal(stream.isCurrent(attempt), false);
  assert.deepEqual(transitions, before);
  assert.equal(stream.claimRetry(), null);
});
