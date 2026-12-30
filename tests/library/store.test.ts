import assert from 'node:assert/strict';
import test from 'node:test';
import { LibraryStore } from '$lib/library/store.svelte';
import { canMarkSeriesWatched, libraryProgress, librarySection } from '$lib/library/selectors';
import { completedRatingSeries } from '$lib/ratings/completion';
import type { LibraryEntry } from '$lib/library/types';
import type { ScheduleShow, ShowDetails } from '$lib/catalog/types';

function memory(initial: LibraryEntry[] = [], saveResult = true) {
  const saves: LibraryEntry[][] = [];
  return {
    saves,
    persistence: {
      load: () => initial,
      save: (entries: LibraryEntry[]) => {
        saves.push(entries);
        return saveResult;
      }
    }
  };
}

const details: ShowDetails = {
  title: 'Show', slug: 'show', synopsis: '', image_url: '', metadata_id: 5, batch: {},
  episode: { a: { episode: '01', show: 'Show', time: '', release_date: '', downloads: [] } }
};
const schedule: ScheduleShow = { title: 'Show', page: 'show', image_url: '', time: '' };
const series = { slug: 'show', anilistId: 5 };
const finished = { ...details, status: 'FINISHED', episode_count: 3, episode: {} };

test('mark as watched completes catalog-only titles once without adding playable releases', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  const entry = store.markSeriesWatched(finished, schedule);
  assert.ok(entry?.following);
  assert.deepEqual(entry.availableEpisodes, []);
  assert.deepEqual(entry.watchedEpisodes, ['1', '2', '3']);
  assert.equal(librarySection(entry), 'completed');
  assert.equal(completedRatingSeries(entry)?.listStatus, 'Completed');
  assert.equal(store.markSeriesWatched(finished, schedule), undefined);
  assert.equal(saves.length, 1);
  const partial = { ...entry, availableEpisodes: ['01', '02'], watchedEpisodes: ['01'] };
  assert.deepEqual(libraryProgress([entry, partial, { ...entry, following: false }]),
    { watched: 4, remaining: 1, total: 5 });
});

test('mark as watched retains existing releases, padded episode labels and taste, and clears resume', () => {
  const store = new LibraryStore(memory().persistence);
  store.setVerdict({ ...finished, image_url: '/poster.jpg', episode: details.episode }, schedule, undefined, 'love');
  store.setResumePoint(series, '01', 95, 1400);
  assert.equal(store.entries[0].resumePoint?.position, 95);
  const entry = store.markSeriesWatched(finished, schedule);
  assert.ok(entry);
  assert.equal(store.entries.length, 1);
  assert.deepEqual(entry.availableEpisodes, ['01']);
  assert.deepEqual(entry.watchedEpisodes, ['01', '2', '3']);
  assert.equal(entry.discoveryVerdict, 'love');
  assert.equal(entry.imageUrl, '/poster.jpg');
  assert.equal(entry.resumePoint, undefined);
  assert.equal(librarySection(entry), 'completed');
});

test('only series with a known, fully released episode count are eligible for completion', () => {
  assert.equal(canMarkSeriesWatched('FINISHED', 0), false);
  assert.equal(canMarkSeriesWatched('FINISHED', undefined), false);
  assert.equal(canMarkSeriesWatched('FINISHED', 1.1), false);
  assert.equal(canMarkSeriesWatched('RELEASING', 3, 3), true);
  assert.equal(canMarkSeriesWatched('RELEASING', 3, 2), false);
});

test('mark as watched rejects invalid series and mismatched identities without writing', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  for (const invalid of [
    { status: 'NOT_YET_RELEASED' }, { status: 'RELEASING' }, { episode_count: 10_001 },
    { metadata_id: 0 }, { slug: '../show' }
  ]) {
    assert.throws(() => store.markSeriesWatched({ ...finished, ...invalid }, schedule));
  }
  assert.throws(() => store.markSeriesWatched(finished, { ...schedule, anilist_id: 6 }), /identity/);
  assert.equal(saves.length, 0);
});

test('a different AniList ID cannot overwrite progress on an existing series', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  store.toggleShow(details, schedule);
  assert.throws(() => store.markSeriesWatched({ ...finished, metadata_id: 6 }, schedule), /different series/);
  assert.deepEqual(store.entries[0].watchedEpisodes, []);
  assert.equal(saves.length, 1);
});

test('unsaved series completion leaves local progress unchanged', () => {
  const store = new LibraryStore(memory([], false).persistence);
  assert.throws(() => store.markSeriesWatched(finished, schedule), /save your progress/);
  assert.deepEqual(store.entries, []);
});

test('only a new transition to completed reports a series for rating', () => {
  const store = new LibraryStore(memory().persistence);
  store.toggleShow({ ...details, status: 'RELEASING', episode_count: 2 }, schedule);
  assert.equal(store.setEpisodeProgress('show', 1), undefined);
  store.syncShow({ ...details, status: 'FINISHED', episode_count: 1, mal_id: 17 }, schedule);
  assert.equal(store.setEpisodeWatched(series, '01', true), undefined);
  assert.equal(store.toggleEpisodeWatched('show', '01'), undefined);
  assert.equal(store.toggleEpisodeWatched('show', '01')?.malId, 17);
  assert.equal(store.setEpisodeProgress('show', 1), undefined);
  assert.equal(store.setEpisodeProgress('show', 0), undefined);
  assert.equal(store.setEpisodeProgress('show', 1)?.slug, 'show');
  assert.equal(store.setEpisodeWatched(series, '01', false), undefined);
  assert.equal(store.setEpisodeWatched(series, '01', true)?.anilistId, 5);
  assert.equal(store.setEpisodeWatched(series, '01', true), undefined);
});

test('mutations persist new entries and skip writes when nothing changes', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  store.toggleShow(details, schedule);
  assert.equal(store.entries.length, 1);
  assert.equal(saves.length, 1);
  store.syncShow(details, schedule);
  assert.equal(saves.length, 1);
});

test('each change to progress or taste persists once', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  store.toggleShow(details, schedule);
  store.setEpisodeWatched({ anilistId: 5, slug: 'renamed' }, '01', true);
  assert.deepEqual(store.entries[0].watchedEpisodes, ['01']);
  store.toggleEpisodeWatched('show', '01');
  assert.deepEqual(store.entries[0].watchedEpisodes, []);
  store.setEpisodeProgress('show', 1);
  assert.deepEqual(store.entries[0].watchedEpisodes, ['01']);
  store.setVerdict(details, schedule, undefined, 'love');
  assert.equal(store.entries[0].discoveryVerdict, 'love');
  assert.equal(saves.length, 5);
});

test('duplicate resume positions skip a write', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  store.toggleShow(details, schedule);
  store.setResumePoint(series, '02', 95, 1400);
  assert.equal(store.entries[0].resumePoint?.position, 95);
  store.setResumePoint(series, '02', 95.4, 1400);
  assert.equal(saves.length, 2);
});

test('a failed save keeps the in-memory change and logs once', () => {
  const { persistence } = memory([], false);
  const store = new LibraryStore(persistence);
  const originalError = console.error;
  const logged: unknown[] = [];
  console.error = (message: unknown) => void logged.push(message);
  try {
    store.toggleShow(details, schedule);
  } finally {
    console.error = originalError;
  }
  assert.equal(store.entries.length, 1);
  assert.equal(logged.length, 1);
});

test('imports merge hydrated backups and report shows that could not be refreshed', async () => {
  const store = new LibraryStore(memory().persistence);
  const addedAt = '2026-01-01T00:00:00.000Z';
  const base = { following: true, addedAt, updatedAt: addedAt };
  const backups = [
    { ...base, ...series, watchedEpisodes: ['01'] },
    { ...base, slug: 'gone', watchedEpisodes: [] }
  ];
  const result = await store.importBackups(backups, {
    timezone: 'UTC', loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    loadShow: async slug => slug === 'gone' ? Promise.reject(new Error('removed')) : details
  });
  assert.deepEqual(result.failed, ['gone']);
  assert.deepEqual(store.entries.map((entry) => entry.slug).sort(), ['gone', 'show']);
});
