import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferMonitor, bufferSample, type BufferSample } from '$lib/player/streaming/buffer';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';

const MIB = 2 ** 20;
const HOUR: BufferSample = {
  ahead: 480, position: 600, duration: 3600, speed: 1, fileBytes: 3600 * MIB,
  bytesPerSecond: 0.2 * MIB, downloaded: false, buffering: false
};

function monitor(base: Partial<BufferSample> = {}) {
  const buffer = new BufferMonitor();
  let now = 1_000;
  return (seconds: number, patch: Partial<BufferSample> = {}) => {
    let warning = null;
    for (let second = 0; second < seconds; second++) {
      warning = buffer.update({ ...HOUR, ...base, ...patch }, now);
      now += 1_000;
    }
    return warning;
  };
}

for (const [ahead, level, label] of [
  [599, 'yellow', '9 min ready'], [299, 'orange', '4 min ready'], [59, 'red', 'under 1 min ready']
] as const) test(`a slow download with ${ahead} seconds ahead is ${level}`, () => {
  assert.deepEqual(monitor({ ahead })(40), { level, label: `Slow download · ${label}`, slow: true });
});

test('more than ten minutes ahead shows nothing', () => {
  assert.equal(monitor({ ahead: 601 })(60), null);
});

test('a healthy start and the first 30 seconds of a slow one show nothing', () => {
  assert.equal(monitor({ ahead: 5, bytesPerSecond: 2 * MIB })(120), null);
  assert.equal(monitor({ ahead: 120 })(30), null);
});

test('a short dip and a single large piece do not change the verdict', () => {
  const healthy = monitor({ bytesPerSecond: 2 * MIB });
  healthy(40);
  assert.equal(healthy(10, { bytesPerSecond: 0 }), null);
  assert.equal(healthy(40, { bytesPerSecond: 0 })?.level, 'yellow');
  const slow = monitor();
  slow(40);
  assert.equal(slow(1, { bytesPerSecond: 10 * MIB })?.level, 'yellow');
});

test('a level holds until the buffer is clearly past its limit', () => {
  const at = monitor();
  at(40);
  assert.equal(at(1, { ahead: 299 })?.level, 'orange');
  assert.equal(at(1, { ahead: 340 })?.level, 'orange');
  assert.equal(at(1, { ahead: 361 })?.level, 'yellow');
  assert.equal(at(1, { ahead: 340 })?.level, 'yellow');
  assert.equal(at(1, { ahead: 700 })?.level, 'yellow');
  assert.equal(at(1, { ahead: 721 }), null);
});

test('a download that barely catches up keeps its warning', () => {
  const at = monitor({ ahead: 30, bytesPerSecond: 0.9 * MIB });
  at(40);
  assert.equal(at(40, { bytesPerSecond: 1.02 * MIB })?.level, 'red');
  assert.equal(at(40, { bytesPerSecond: 1.2 * MIB }), null);
});

test('a seek judges the new position at once without blaming a healthy download', () => {
  const slow = monitor();
  slow(40);
  assert.equal(slow(1, { position: 1800, ahead: 0 })?.level, 'red');
  assert.equal(slow(1, { position: 600, ahead: 800 }), null);
  const healthy = monitor({ bytesPerSecond: 2 * MIB });
  healthy(40);
  assert.equal(healthy(1, { position: 1800, ahead: 0, buffering: true }), null);
  assert.equal(healthy(5, { position: 1800, ahead: 10 }), null);
});

test('a growing buffer clears the warning while paused', () => {
  const at = monitor({ ahead: 250 });
  assert.equal(at(40)?.level, 'orange');
  assert.equal(at(60, { ahead: 400 })?.level, 'yellow');
  assert.equal(at(60, { ahead: 750 }), null);
});

test('playback speed raises the rate a video needs', () => {
  const bytesPerSecond = 1.3 * MIB;
  assert.equal(monitor({ bytesPerSecond })(40), null);
  assert.equal(monitor({ bytesPerSecond, speed: 2 })(40)?.level, 'yellow');
});

test('a video with enough ready for the remaining time shows nothing', () => {
  assert.equal(monitor({ position: 3400, ahead: 200 })(40), null);
  assert.equal(monitor({ position: 3400, ahead: 170 })(40), null);
  assert.equal(monitor({ position: 3400, ahead: 50 })(40)?.level, 'red');
  assert.equal(monitor({ ahead: 30, downloaded: true, buffering: true })(40), null);
});

test('an unknown duration only warns about an actual stall', () => {
  assert.equal(monitor({ duration: 0, ahead: null })(40), null);
  assert.equal(monitor({ duration: 0, ahead: null, buffering: true })(5)?.level, 'red');
});

test('a stall is red and names missing data', () => {
  const at = monitor({ bytesPerSecond: 2 * MIB });
  at(5);
  const stalled = { ahead: 0, buffering: true };
  assert.deepEqual(at(3, stalled), { level: 'red', label: 'Slow download · buffering', slow: false });
  assert.equal(at(12, { ...stalled, bytesPerSecond: 0 })?.label, 'Download stalled');
  assert.equal(monitor({ bytesPerSecond: 0 })(40)?.label, 'Download stalled · 8 min ready');
});

test('a break in the measurements starts a new judgement', () => {
  const buffer = new BufferMonitor();
  for (let second = 0; second < 40; second++) buffer.update(HOUR, second * 1_000);
  assert.equal(buffer.update(HOUR, 100_000), null);
});

test('the backend rate counts as MiB per second', () => {
  const video = { name: 'a.mkv', components: [], length: 100 * MIB, included: true };
  const torrent: CurrentTorrent = { id: 1, fileId: 0, video, details: { info_hash: 'x', output_folder: '', files: [video] } };
  const live = { download_speed: { mbps: 1.5 }, peers: 1, seen_peers: 1, connecting_peers: 0, fetched_bytes: 0 };
  const stats: TorrentStats = {
    state: 'live', file_bytes: 50 * MIB, progress_bytes: 50 * MIB, finished: false, piece_count: 100, piece_ranges: [0, 50], live
  };
  const playback = { paused: false, time: 0, duration: 1000, volume: 80, muted: false, speed: 1 };
  const sample = bufferSample(stats, torrent, playback, 100, false);
  assert.deepEqual([sample.bytesPerSecond, sample.ahead, sample.downloaded], [1.5 * MIB, 400, false]);
});
