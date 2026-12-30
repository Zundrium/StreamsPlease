import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryExport, parseLibraryExport } from '$lib/library/backup';
import { hydrateLibraryBackups } from '$lib/library/hydrate-backup';
import { details, entry, readStored } from './fixtures.ts';

const extra = { retiredNumericId: 72 };

test('stored entries and backups with a retired numeric key load and drop it', async () => {
  const [stored] = readStored([{ ...entry(), ...extra }]);
  assert.equal(stored.slug, 'show-a');
  assert.equal(Object.hasOwn(stored, 'retiredNumericId'), false);
  const file = JSON.parse(createLibraryExport([entry()]));
  file.entries[0] = { ...file.entries[0], ...extra };
  const loaders = { timezone: 'UTC', loadSchedule: async () => ({ tz: 'UTC', schedule: {} }) };
  for (const loadShow of [async () => details('show-a', 1), async () => { throw new Error('offline'); }]) {
    const { entries } = await hydrateLibraryBackups(parseLibraryExport(JSON.stringify(file)), { ...loaders, loadShow });
    assert.equal(entries[0].slug, 'show-a');
    assert.equal(Object.hasOwn(entries[0], 'retiredNumericId'), false);
  }
});
