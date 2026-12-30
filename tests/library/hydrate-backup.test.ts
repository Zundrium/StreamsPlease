import assert from 'node:assert/strict';
import test from 'node:test';
import { hydrateLibraryBackups } from '$lib/library/hydrate-backup';
import type { LibraryBackupEntry, LibraryEntry } from '$lib/library/types';
import { details, entry } from './fixtures.ts';

function backup(slug: string, anilistId?: number): LibraryBackupEntry {
  return {
    anilistId,
    slug,
    following: true,
    discoveryVerdict: 'love',
    watchedEpisodes: ['01'],
    addedAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-02T00:00:00.000Z'
  };
}

function measuredLoader(batches: number[]) {
  let active = 0;
  return async (slug: string) => {
    batches.push(++active);
    await Promise.resolve();
    active -= 1;
    if (slug === 'c') throw new Error('boom');
    return details(slug, undefined, ['02']);
  };
}

function checkFallback(fallback: LibraryEntry) {
  assert.equal(fallback.slug, 'c');
  assert.equal(fallback.title, 'c');
  assert.equal(fallback.anilistId, 3);
  assert.equal(fallback.imageUrl, '');
  assert.deepEqual(fallback.availableEpisodes, []);
  assert.deepEqual(fallback.watchedEpisodes, ['01']);
  assert.equal(fallback.updatedAt, '2025-01-02T00:00:00.000Z');
}

test('hydrateLibraryBackups keeps going when a show fails', async () => {
  const batches: number[] = [];
  const backups = ['a', 'b', 'c', 'd', 'e', 'f'].map((slug, index) => backup(slug, index + 1));
  const { entries, failed } = await hydrateLibraryBackups(backups, {
    timezone: 'UTC', concurrency: 2, loadShow: measuredLoader(batches),
    loadSchedule: async () => { throw new Error('schedule down'); }
  });
  assert.deepEqual(failed, ['c']);
  assert.equal(entries.length, 6);
  assert.ok(Math.max(...batches) <= 2);
  checkFallback(entries[2]);
  assert.equal(entries[0].title, 'Title a');
  assert.deepEqual(entries[0].availableEpisodes, ['02']);
  assert.equal(entries[0].updatedAt, '2025-01-02T00:00:00.000Z');
});

test('hydrateLibraryBackups returns nothing for an empty backup', async () => {
  const result = await hydrateLibraryBackups([], {
    timezone: 'UTC',
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    loadShow: async () => {
      throw new Error('unused');
    }
  });
  assert.deepEqual(result, { entries: [], failed: [] });
});

test('hydrateLibraryBackups keeps local metadata when a known show cannot be refreshed', async () => {
  const local = entry({ anilistId: 7, slug: 'known', title: 'Known show', imageUrl: 'cover.jpg',
    following: false, availableEpisodes: ['01', '02'] });
  const { entries, failed } = await hydrateLibraryBackups([backup('known', 7)], {
    timezone: 'UTC', existing: [local],
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    loadShow: async () => { throw new Error('offline'); }
  });
  assert.deepEqual(failed, ['known']);
  assert.equal(entries[0].title, 'Known show');
  assert.equal(entries[0].imageUrl, 'cover.jpg');
  assert.deepEqual(entries[0].availableEpisodes, ['01', '02']);
  assert.equal(entries[0].following, true);
  assert.deepEqual(entries[0].watchedEpisodes, ['01']);
});

test('a reused provider page cannot import progress under a different AniList ID', async () => {
  const { entries, failed } = await hydrateLibraryBackups([backup('reused', 7)], {
    timezone: 'UTC', existing: [entry({ slug: 'reused', anilistId: 8, title: 'Unrelated' })],
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    loadShow: async () => details('reused', 8)
  });
  assert.deepEqual(failed, ['reused']);
  assert.equal(entries[0].anilistId, 7);
  assert.equal(entries[0].title, 'reused');
  assert.deepEqual(entries[0].watchedEpisodes, ['01']);
});
