import assert from 'node:assert/strict';
import test from 'node:test';
import { LibraryStore } from '../src/lib/library-store.svelte.ts';
import { canMarkSeriesWatched, libraryProgress, librarySection } from '../src/lib/library.ts';
import { completedRatingSeries } from '../src/lib/ratings/completion.ts';
import type { LibraryEntry, SubsPleaseScheduleShow, SubsPleaseShowResponse } from '../src/lib/types.ts';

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

const details = {
  title: 'Show', slug: 'show', synopsis: '', image_url: '', metadata_id: 5, batch: {},
  episode: { a: { episode: '01', show: 'Show', time: '', release_date: '', downloads: [] } }
} as SubsPleaseShowResponse;
const schedule: SubsPleaseScheduleShow = { title: 'Show', page: 'show', image_url: '', time: '' };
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
  const { persistence } = memory();
  const store = new LibraryStore(persistence);
  store.setVerdict({ ...finished, image_url: '/poster.jpg', episode: details.episode }, schedule, undefined, 'love');
  store.setResumePoint({ anilistId: 5, slug: 'show' }, '01', 95, 1400);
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

test('mark as watched rejects unreleased, incomplete and oversized seasons or mismatched identities', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  assert.equal(canMarkSeriesWatched('FINISHED', 0), false);
  assert.equal(canMarkSeriesWatched('FINISHED', undefined), false);
  assert.equal(canMarkSeriesWatched('FINISHED', 1.1), false);
  assert.equal(canMarkSeriesWatched('RELEASING', 3, 3), true);
  assert.equal(canMarkSeriesWatched('RELEASING', 3, 2), false);
  for (const invalid of [
    { status: 'NOT_YET_RELEASED' }, { status: 'RELEASING' }, { episode_count: 10_001 },
    { metadata_id: 0 }, { slug: '../show' }
  ]) {
    assert.throws(() => store.markSeriesWatched({ ...finished, ...invalid }, schedule));
  }
  assert.throws(() => store.markSeriesWatched(finished, { ...schedule, anilist_id: 6 }), /identity/);
  assert.equal(saves.length, 0);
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
  const { persistence } = memory();
  const store = new LibraryStore(persistence);
  const identity = { slug: 'show', anilistId: 5 };
  store.toggleShow({ ...details, status: 'RELEASING', episode_count: 2 }, schedule);
  assert.equal(store.setEpisodeProgress('show', 1), undefined);
  store.syncShow({ ...details, status: 'FINISHED', episode_count: 1, mal_id: 17 }, schedule);
  assert.equal(store.setEpisodeWatched(identity, '01', true), undefined);
  assert.equal(store.toggleEpisodeWatched('show', '01'), undefined);
  assert.equal(store.toggleEpisodeWatched('show', '01')?.malId, 17);
  assert.equal(store.setEpisodeProgress('show', 1), undefined);
  assert.equal(store.setEpisodeProgress('show', 0), undefined);
  assert.equal(store.setEpisodeProgress('show', 1)?.slug, 'show');
  assert.equal(store.setEpisodeWatched(identity, '01', false), undefined);
  assert.equal(store.setEpisodeWatched(identity, '01', true)?.anilistId, 5);
  assert.equal(store.setEpisodeWatched(identity, '01', true), undefined);
});

test('mutations persist new entries and skip writes when nothing changes', () => {
  const { persistence, saves } = memory();
  const store = new LibraryStore(persistence);
  store.toggleShow(details, schedule);
  assert.equal(store.entries.length, 1);
  assert.equal(saves.length, 1);
  store.syncShow(details, schedule);
  assert.equal(saves.length, 1);
  store.setEpisodeWatched({ anilistId: 5, slug: 'renamed' }, '01', true);
  assert.deepEqual(store.entries[0].watchedEpisodes, ['01']);
  store.toggleEpisodeWatched('show', '01');
  assert.deepEqual(store.entries[0].watchedEpisodes, []);
  store.setEpisodeProgress('show', 1);
  assert.deepEqual(store.entries[0].watchedEpisodes, ['01']);
  store.setVerdict(details, schedule, undefined, 'love');
  assert.equal(store.entries[0].discoveryVerdict, 'love');
  assert.equal(saves.length, 5);
  store.setResumePoint({ anilistId: 5, slug: 'show' }, '02', 95, 1400);
  assert.equal(store.entries[0].resumePoint?.position, 95);
  store.setResumePoint({ anilistId: 5, slug: 'show' }, '02', 95.4, 1400);
  assert.equal(saves.length, 6);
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
  const { persistence } = memory();
  const store = new LibraryStore(persistence);
  const result = await store.importBackups(
    [
      { slug: 'show', anilistId: 5, following: true, watchedEpisodes: ['01'], addedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
      { slug: 'gone', following: true, watchedEpisodes: [], addedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
    ],
    {
      timezone: 'UTC',
      loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
      loadShow: async (slug) => {
        if (slug === 'gone') throw new Error('removed');
        return details;
      }
    }
  );
  assert.deepEqual(result.failed, ['gone']);
  assert.deepEqual(store.entries.map((entry) => entry.slug).sort(), ['gone', 'show']);
});
