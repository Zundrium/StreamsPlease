import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryExport, parseLibraryExport } from '$lib/library/backup';
import { readLibraryState, saveLibrary } from '$lib/library/local-storage';
import { MemoryStorage } from '../support/memory-storage.ts';
import { T0, T1, entry, readStored } from './fixtures.ts';

test('a missing library, an explicitly cleared library and damaged storage are distinct during sync', () => {
  const storage = new MemoryStorage();
  const read = () => readLibraryState(storage);
  assert.deepEqual(read(), { entries: [], valid: true, stored: false });
  storage.values.set('streamsplease.library.v2', '[]');
  assert.deepEqual(read(), { entries: [], valid: true, stored: true });
  for (const raw of ['{', '{}', JSON.stringify([entry(), null])]) {
    storage.values.set('streamsplease.library.v2', raw);
    assert.equal(read().valid, false);
    assert.equal(storage.values.get('streamsplease.library.v2'), raw);
  }
});

test('readLibraryState migrates legacy metadataId and drops malformed entries', () => {
  const loaded = readStored([
    { slug: 'legacy', title: 'Legacy', metadataId: 42, watchedEpisodes: ['2', '1', '1'] },
    { slug: 'Bad Slug', title: 'Bad' },
    { slug: 'no-title' },
    'junk',
    null
  ]);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].anilistId, 42);
  assert.equal(loaded[0].following, true);
  assert.deepEqual(loaded[0].watchedEpisodes, ['1', '2']);
});

test('readLibraryState repairs duplicate slugs and anilist ids', () => {
  const loaded = readStored([
    entry({ anilistId: 1, slug: 'x', watchedEpisodes: ['01'], updatedAt: T0 }),
    entry({ anilistId: 2, slug: 'x', watchedEpisodes: ['02'], updatedAt: T1, title: 'Newer' }),
    entry({ anilistId: 1, slug: 'y', watchedEpisodes: ['03'], updatedAt: T0 }),
    entry({ anilistId: 3, slug: 'z' })
  ]);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].anilistId, 1);
  assert.equal(loaded[0].slug, 'x');
  assert.equal(loaded[0].title, 'Newer');
  assert.deepEqual(loaded[0].watchedEpisodes, ['01', '02', '03']);
  assert.equal(loaded[1].slug, 'z');
  assert.doesNotThrow(() => parseLibraryExport(createLibraryExport(loaded)));
});

test('saveLibrary reports success and failure', () => {
  const ok = new MemoryStorage();
  assert.equal(saveLibrary([entry()], ok), true);

  const broken = new MemoryStorage();
  broken.failWith = new Error('denied');
  assert.equal(saveLibrary([entry()], broken), false);
});

test('saveLibrary clears caches and retries once on quota errors', () => {
  const quota = new MemoryStorage();
  quota.values.set('streamsplease.catalog-results.v1', 'x');
  quota.values.set('streamsplease.season-cache.v1:extra', 'x');
  quota.failWith = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  quota.failTimes = 1;
  assert.equal(saveLibrary([entry()], quota), true);
  assert.equal(quota.values.has('streamsplease.catalog-results.v1'), false);
  assert.equal(quota.values.has('streamsplease.season-cache.v1:extra'), false);
  assert.equal(quota.values.has('streamsplease.library.v2'), true);

  const stuck = new MemoryStorage();
  stuck.failWith = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  assert.equal(saveLibrary([entry()], stuck), false);
});
