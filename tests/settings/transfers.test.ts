import assert from 'node:assert/strict';
import test from 'node:test';
import { SettingsTransfer, libraryTransferTitle } from '$lib/pages/settings/transfer.svelte';
import { exportMappings, exportSummary, importMappings, importSummary } from '$lib/pages/settings/ratings-transfer';
import type { BackendArgs, BackendCall } from '$lib/backend/command-contract';
import type { MalRating } from '$lib/ratings/types';

const first = { malId: 7, anilistId: 70 };
const second = { malId: 8, anilistId: 80 };
const row: MalRating = {
  title: 'Preview', score: 9, malId: first.malId, listStatus: 'Completed', episodes: 12, watched: 12
};

test('a pending transfer ignores duplicate actions, then publishes a single result', async () => {
  const transfer = new SettingsTransfer();
  let save!: (message: string) => void;
  const pending = new Promise<string>((resolve) => { save = resolve; });
  const exporting = transfer.run('export', () => pending);
  await transfer.run('import', async () => 'Unexpected import');
  assert.equal(transfer.busy, 'export');
  save('Saved');
  await exporting;
  assert.equal(transfer.busy, null);
  assert.deepEqual(transfer.result, { action: 'export', kind: 'success', description: 'Saved' });
  assert.equal(libraryTransferTitle(transfer.result!), 'Library exported');
});

test('failed transfers report errors, while cancellation clears the previous result', async () => {
  const transfer = new SettingsTransfer();
  await transfer.run('import', async () => { throw new Error('Unreadable file'); });
  assert.equal(transfer.busy, null);
  assert.equal(transfer.result?.description, 'Unreadable file');
  assert.equal(libraryTransferTitle(transfer.result!), 'Could not import library');
  await transfer.run('export', async () => undefined);
  assert.equal(transfer.busy, null);
  assert.equal(transfer.result, null);
});

test('rating transfers send only missing identities and stop when the viewer changes', async () => {
  const requests: BackendArgs<'rating_mappings'>[] = [];
  const call = (async (_name: string, args: BackendArgs<'rating_mappings'>) => {
    requests.push(args);
    return [second];
  }) as BackendCall;
  const rows = [row, { ...row, malId: second.malId }];
  assert.deepEqual(await importMappings(call, rows, [first], () => true), [first, second]);
  assert.deepEqual(await exportMappings(call, [first, { anilistId: 80 }], [], () => true), [second]);
  assert.deepEqual(await importMappings(call, rows, [], () => false), []);
  assert.deepEqual(await exportMappings(call, [{ anilistId: 80 }], [], () => false), []);
  assert.deepEqual(requests, [{ source: 'myanimelist', ids: [8] }, { source: 'anilist', ids: [80] }]);
});

test('rating transfer summaries count skipped rows and distinguish unmatched imports', () => {
  const summary = importSummary({ added: 2, updated: 1, kept: 5, skipped: 2, unlinked: 1 }, 3);
  assert.match(summary, /2 added, 1 replaced, 5 kept, 5 skipped/);
  assert.match(summary, /1 saved with a MyAnimeList ID only/);
  assert.equal(exportSummary(1, 1), 'Exported 1 rating.');
  assert.equal(exportSummary(2, 4), 'Exported 2 ratings. Skipped 2 without a unique MyAnimeList ID.');
});
