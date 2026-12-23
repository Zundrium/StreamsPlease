import assert from 'node:assert/strict';
import test from 'node:test';
import { callPreviewBackend } from '../src/lib/backend/preview.ts';
import {
  chapterSegments, introSkipTarget, mergeEpisodeSegments, nextEpisodeAvailable, normalizeChapters, segmentRequest
} from '../src/lib/player/episode-segments.ts';
import { OBSERVED_PROPERTIES } from '../src/lib/player/mpv-config.ts';

const series = { anilistId: 154587, episode: '02' };
const opening = { kind: 'opening', start: 35, end: 125 } as const;
const ending = { kind: 'ending', start: 1300, end: 1390 } as const;

test('named chapters end at the next boundary, preserving the cold open and post-credits scene', () => {
  assert.ok(OBSERVED_PROPERTIES.some(([name, format]) => name === 'chapter-list' && format === 'node'));
  for (const [op, ed] of [
    ['OP', 'ED'], [' Opening Credits ', 'End Credits'], ['02. OP1 - Song', 'ED: Song'],
    ['intro', 'OUTRO'], ['Opening Theme', 'Ending 2'], ['ＯＰ', 'ＥＤ'], ['オープニング', 'エンディング']
  ]) {
    const chapters = normalizeChapters([
      { time: 0, title: 'Prologue' }, { time: 35, title: op }, { time: 125 },
      { time: 1300, title: ed }, { time: 1390, title: 'Preview' }
    ]);
    assert.deepEqual(chapterSegments(chapters, 1440), [opening, ending]);
  }
});

test('only a short final ending can use the end of the video as its boundary', () => {
  const last = (title: string, time: number) => chapterSegments(normalizeChapters([{ title, time }]), 1390);
  assert.deepEqual(last('ED', 1300), [ending]);
  assert.deepEqual(last('OP', 1300), []);
  assert.deepEqual(last('Ending', 280), []);
  assert.deepEqual(last('ED', 1389), []);
  assert.deepEqual(last('ED', 1460), []);
  assert.deepEqual(last('Ending scene', 1300), []);
  assert.deepEqual(chapterSegments([{ kind: 'opening', time: 0 }, { time: 90 }], 100), []);
  assert.deepEqual(chapterSegments([{ kind: 'ending', time: 0 }, { time: 90 },
    { kind: 'opening', time: 135 }, { time: 180 }], 1440), []);
});

test('malformed chapter lists cannot generate partial or fabricated boundaries', () => {
  for (const input of [
    null, 'op', {}, [null], [{ time: '0' }], [{ time: -1 }], [{ time: Infinity }],
    [{ time: NaN }], [{ time: 86401 }], [{ time: 40 }, { time: 40 }], [{ time: 50 }, { time: 1 }],
    Array.from({ length: 513 }, (_, time) => ({ time }))
  ]) assert.deepEqual(normalizeChapters(input), []);
  for (const title of [false, null, {}, 'OP' + ' '.repeat(300), 'Opening scene', 'Editor', 'Episode 01']) {
    assert.deepEqual(chapterSegments(normalizeChapters([{ time: 0, title }, { time: 90 }]), 1440), []);
  }
});

test('a zero-time opening starts at the left edge and stays there when online timings are merged', () => {
  const first = { kind: 'opening', start: 0, end: 90 };
  const embedded = chapterSegments(normalizeChapters([{ time: 0, title: 'OP' }, { time: 90 }]), 1440);
  assert.deepEqual(embedded, [first]);
  assert.deepEqual(mergeEpisodeSegments(embedded, [{ ...first, start: 2 }, ending], 1440), [first, ending]);
});

test('skip intro targets the exact end only inside the opening, including on rewind', () => {
  const segments = [{ ...opening, start: 35.25, end: 125.75 }, ending];
  assert.equal(introSkipTarget(35.24, segments), undefined);
  assert.equal(introSkipTarget(35.25, segments), 125.75);
  assert.equal(introSkipTarget(125.74, segments), 125.75);
  assert.equal(introSkipTarget(125.75, segments), undefined);
  assert.equal(introSkipTarget(1300, segments), undefined);
  assert.equal(introSkipTarget(90, segments), 125.75);
  assert.equal(introSkipTarget(0, [{ ...opening, start: 0 }]), 125);
  assert.equal(introSkipTarget(45, []), undefined);
  assert.equal(introSkipTarget(NaN, segments), undefined);
});

test('next episode follows the ending start, including earlier and later endings, and hides on rewind', () => {
  const early = (time: number) => nextEpisodeAvailable(time, 1440, ending, false);
  assert.equal(early(1299.99), false);
  assert.equal(early(1300), true);
  assert.equal(early(1391), true);
  assert.equal(early(1280), false);
  const late = { ...ending, start: 1395, end: 1440 };
  assert.equal(nextEpisodeAvailable(1360, 1440, late, false), false);
  assert.equal(nextEpisodeAvailable(1395, 1440, late, true), true);
});

test('the 80-second fallback waits for missing ending data and survives a failed lookup', () => {
  assert.equal(nextEpisodeAvailable(1359.9, 1440, undefined, false), false);
  assert.equal(nextEpisodeAvailable(1360, 1440, undefined, true), false);
  assert.equal(nextEpisodeAvailable(1360, 1440, undefined, false), true);
  assert.equal(nextEpisodeAvailable(1440, 1440, undefined, true), true);
  assert.equal(nextEpisodeAvailable(0, 50, undefined, false), false);
  assert.equal(nextEpisodeAvailable(20, 0, undefined, false), false);
  assert.equal(nextEpisodeAvailable(NaN, 1440, ending, false), false);
});

test('online timings require an enabled lookup, known ID, numbered episode, runtime and missing markers', () => {
  assert.equal(segmentRequest(false, series, 1440, []), undefined);
  assert.equal(segmentRequest(true, series, 1440, [opening, ending]), undefined);
  for (const episode of ['0', '00', '01.5', '12v2', 'OVA', 'SP1', '123456', '-1', '1 ']) {
    assert.equal(segmentRequest(true, { ...series, episode }, 1440, []), undefined);
  }
  for (const anilistId of [undefined, -1, 0, 0.1, 2147483648, Infinity, NaN]) {
    assert.equal(segmentRequest(true, { ...series, anilistId }, 1440, []), undefined);
  }
  for (const duration of [NaN, Infinity, 0, -1, 86401]) {
    assert.equal(segmentRequest(true, series, duration, []), undefined);
  }
  assert.deepEqual(segmentRequest(true, series, 1566.75, [opening]), { anilistId: 154587, episode: 2, duration: 1567 });
});

test('local markers win and a conflicting online edition cannot supply the missing marker', () => {
  const embedded = [opening];
  assert.deepEqual(mergeEpisodeSegments(embedded, [ending, { ...opening, start: 36 }], 1440), [opening, ending]);
  assert.deepEqual(mergeEpisodeSegments(embedded, [ending, { ...opening, start: 12 }], 1440), embedded);
  assert.deepEqual(mergeEpisodeSegments(embedded, [{ ...ending, start: 110, end: 185 }], 1440), embedded);
  assert.deepEqual(mergeEpisodeSegments(embedded, [{ ...ending, start: 5, end: 30 }], 1440), embedded);
  assert.deepEqual(mergeEpisodeSegments(embedded, [ending], 1389.7), [opening, { ...ending, end: 1389.7 }]);
  for (const response of [null, {}, [1], [ending, ending, opening], [{ ...ending, start: '1300' }],
    [{ ...ending, end: Infinity }], [{ ...ending, kind: 'recap' }], [{ ...ending, end: 1441 }]]) {
    assert.deepEqual(mergeEpisodeSegments(embedded, response, 1440), embedded);
  }
});

test('browser preview supplies bounded episode timings only for its fixture runtime', async () => {
  const request = segmentRequest(true, series, 888, []);
  assert.ok(request);
  const result = await callPreviewBackend('episode_segments', request);
  assert.deepEqual(mergeEpisodeSegments([], result, 888), [
    { kind: 'opening', start: 22, end: 112 }, { kind: 'ending', start: 780, end: 870 }
  ]);
  assert.deepEqual(await callPreviewBackend('episode_segments', { ...request, duration: 600 }), []);
});
