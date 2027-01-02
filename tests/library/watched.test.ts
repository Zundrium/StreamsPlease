import assert from 'node:assert/strict';
import test from 'node:test';
import {
  firstUnwatchedEpisode,
  isCaughtUp,
  isSeriesComplete,
  nextUnwatchedEpisode,
  watchedCount
} from '$lib/library/selectors';
import { finishEpisode, setEpisodeProgress, setEpisodeWatched, toggleEpisodeWatched } from '$lib/library/watched';
import { followSharedSeries, syncLibraryShow } from '$lib/library/membership';
import { setResumePoint } from '$lib/library/resume';
import type { LibraryEntry } from '$lib/library/types';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profilePreferences, serializeProfile
} from '$lib/sync/profile';
import { T0, T1, T2, entry, details, roundTrip, scheduleShow } from './fixtures.ts';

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

test('finishing an episode marks earlier known episodes without inventing or touching others', () => {
  const finish = (availableEpisodes: string[], episode: string, watchedEpisodes: string[] = []) =>
    finishEpisode([entry({ availableEpisodes, watchedEpisodes })], { slug: 'show-a' }, episode, T1)[0].watchedEpisodes;
  assert.deepEqual(finish(['13', '14', '15', '16'], '15'), ['13', '14', '15']);
  assert.deepEqual(finish(['1', '4.5', '5', '6', 'Special'], '5'), ['1', '4.5', '5']);
  assert.deepEqual(finish(['1', '2', 'Special'], 'Special'), ['Special']);
  assert.deepEqual(finish(['01', '02', '05', '06'], '5', ['1', '06']), ['01', '02', '05', '06']);
  assert.deepEqual(finish(['05'], '05'), ['05']);
  const done = [entry({ watchedEpisodes: ['02', '01'] })];
  assert.equal(finishEpisode(done, { slug: 'show-a' }, '02'), done);
  assert.deepEqual(setEpisodeWatched([entry()], { slug: 'show-a' }, '3', true)[0].watchedEpisodes, ['03']);
});

test('refreshed episode labels keep their progress and an empty list keeps the known episodes', () => {
  const resumePoint = { episode: '2', position: 90, updatedAt: T1 };
  const saved = entry({ availableEpisodes: ['2'], watchedEpisodes: ['1'], resumePoint });
  const [refreshed] = syncLibraryShow([saved], details('show-a', 1), scheduleShow('show-a', 1));
  assert.deepEqual([refreshed.watchedEpisodes, refreshed.resumePoint?.episode], [['01'], '02']);
  const [empty] = syncLibraryShow([refreshed], details('show-a', 1, []), scheduleShow('show-a', 1));
  assert.deepEqual(empty.availableEpisodes, ['01', '02', '03']);
});

test('tracked Cinemeta progress survives a sync round trip and a merge with another device', () => {
  const identity = { slug: 'imdb-tt0903747-s2', title: 'Example', imageUrl: 'https://images.metahub.space/a.jpg' };
  const followed = followSharedSeries([], { ...identity, episode: '05' }, undefined, T0);
  const synced = syncLibraryShow(followed, details(identity.slug, undefined, ['04', '05', '06']), scheduleShow(identity.slug));
  const profile = (library: LibraryEntry[]) => ({
    library, ratings: [], preferences: profilePreferences(DEFAULT_SETTINGS, true)
  });
  const first = captureProfile(undefined, profile(synced), '1'.repeat(32), '2'.repeat(32), Date.parse(T0));
  const progress = setResumePoint(finishEpisode(synced, identity, '05', T1), identity, '06', 90, 1000, T1);
  const local = captureProfile(first, profile(progress), first.id, '2'.repeat(32), Date.parse(T1));
  const received = parseProfile(serializeProfile(local), first.id);
  const [restored] = materializeProfile(mergeProfiles(first, received), synced).library;
  assert.deepEqual(roundTrip([restored]), roundTrip(progress));
  assert.deepEqual([restored.watchedEpisodes, restored.resumePoint?.episode], [['04', '05'], '06']);
});
