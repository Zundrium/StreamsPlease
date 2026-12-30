import assert from 'node:assert/strict';
import test from 'node:test';
import {
  firstUnwatchedEpisode,
  isCaughtUp,
  isSeriesComplete,
  nextUnwatchedEpisode,
  watchedCount
} from '$lib/library/selectors';
import { setEpisodeProgress, setEpisodeWatched, toggleEpisodeWatched } from '$lib/library/watched';
import { syncLibraryShow } from '$lib/library/membership';
import { T1, T2, entry, details, scheduleShow } from './fixtures.ts';

test('episode reducers resolve by anilist id when slug differs and do not mutate', () => {
  const entries = [entry({ anilistId: 7, slug: 'real-slug' })];
  const identity = { anilistId: 7, slug: 'other-slug' };
  const marked = setEpisodeWatched(entries, identity, '01', true, T1);
  assert.deepEqual(marked[0].watchedEpisodes, ['01']);
  assert.equal(marked[0].updatedAt, T1);
  assert.deepEqual(entries[0].watchedEpisodes, []);
  assert.equal(setEpisodeWatched(marked, identity, '01', true), marked);
  const toggled = toggleEpisodeWatched(marked, identity, '01', T2);
  assert.deepEqual(toggled[0].watchedEpisodes, []);
  assert.equal(toggleEpisodeWatched(entries, { slug: 'missing' }, '01'), entries);
});

test('bulk episode progress rounds, clamps and preserves unchanged entries', () => {
  const entries = [entry({ anilistId: 7, slug: 'real-slug' })];
  const progress = setEpisodeProgress(entries, { slug: 'real-slug' }, 2.4, T1);
  assert.deepEqual(progress[0].watchedEpisodes, ['01', '02']);
  assert.equal(setEpisodeProgress(progress, { slug: 'real-slug' }, 2), progress);
  assert.deepEqual(setEpisodeProgress(progress, { slug: 'real-slug' }, 99)[0].watchedEpisodes, ['01', '02', '03']);
});

test('watchedCount and nextUnwatchedEpisode handle mixed episode formats', () => {
  const item = entry({ availableEpisodes: ['1', '2', '12.5', '13'], watchedEpisodes: ['1', '2'] });
  assert.equal(watchedCount(item), 2);
  assert.equal(nextUnwatchedEpisode(item), '12.5');
  const padded = entry({ availableEpisodes: ['01', '02', '10'], watchedEpisodes: ['01', '02'] });
  assert.equal(nextUnwatchedEpisode(padded), '10');
  assert.equal(nextUnwatchedEpisode(entry({ availableEpisodes: ['1'], watchedEpisodes: ['1'] })), undefined);
});

test('isSeriesComplete falls back to the released episode count when status is unknown', () => {
  assert.equal(isSeriesComplete(entry({ episodeCount: 3 })), true);
  assert.equal(isSeriesComplete(entry({ episodeCount: 3, watchedEpisodes: ['01'] })), true);
  assert.equal(isSeriesComplete(entry({ episodeCount: 12 })), false);
  assert.equal(isSeriesComplete(entry()), false);
  assert.equal(isSeriesComplete(entry({ episodeCount: 0, availableEpisodes: [] })), false);
});

test('caught up requires watching every available episode of a followed airing series', () => {
  const series = entry({ status: 'RELEASING', episodeCount: 12, watchedEpisodes: ['01', '02', '03'] });
  assert.equal(isCaughtUp(series), true);
  assert.equal(isCaughtUp({ ...series, watchedEpisodes: ['01', '02', 'special'] }), false);
  assert.equal(isCaughtUp({ ...series, availableEpisodes: [] }), false);
  assert.equal(isCaughtUp({ ...series, following: false, discoveryVerdict: 'maybe' }), false);
  assert.equal(isCaughtUp({ ...series, status: 'FINISHED' }), false);
  assert.equal(isCaughtUp({ ...series, episodeCount: 3 }), false);
});

test('a new release or reducing progress takes a series out of the caught-up state', () => {
  const series = entry({ episodeCount: 12, watchedEpisodes: ['01', '02', '03'] });
  const [released] = syncLibraryShow([series], details(series.slug, series.anilistId, ['01', '02', '03', '04']), scheduleShow(series.slug));
  assert.equal(isCaughtUp(released), false);
  const [caughtUp] = setEpisodeProgress([released], released, 4);
  assert.equal(isCaughtUp(caughtUp), true);
  assert.equal(isCaughtUp(setEpisodeProgress([caughtUp], caughtUp, 2)[0]), false);
});

test('firstUnwatchedEpisode starts new series at the first released episode', () => {
  assert.equal(firstUnwatchedEpisode(['3', '1', '2']), '1');
  assert.equal(firstUnwatchedEpisode(['3', '1', '2'], ['1', '2']), '3');
  assert.equal(firstUnwatchedEpisode(['10', '2', '1'], ['1']), '2');
  assert.equal(firstUnwatchedEpisode(['1', '2'], ['1', '2']), undefined);
  assert.equal(firstUnwatchedEpisode([]), undefined);
});
