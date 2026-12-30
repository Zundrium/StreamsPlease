import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpdateController } from '$lib/updates/controller';
import type { AppUpdateStatus, UpdateCheckResult, UpdateDownloadEvent } from '$lib/updates/types';

const offer = { status: 'available', version: '0.2.0', currentVersion: '0.1.0', notes: 'Consent first' } as const;

function fixture(next: () => UpdateCheckResult = () => offer, fail = false) {
  const statuses: Array<AppUpdateStatus | null> = [];
  const calls = { checks: 0, installs: 0 };
  let report: ((event: UpdateDownloadEvent) => void) | undefined;
  const controller = createUpdateController({
    checkForUpdate: async () => { calls.checks++; return next(); },
    installPendingUpdate: async (onEvent) => {
      calls.installs++;
      report = onEvent;
      if (fail) throw new Error('Network interrupted');
    },
    onStatusChange: (status) => statuses.push(status)
  });
  return { ...controller, calls, statuses, emit: (event: UpdateDownloadEvent) => report?.(event) };
}

test('an available update waits for explicit acceptance before downloading', async () => {
  const { check, calls, statuses } = fixture();
  await check();
  assert.equal(calls.installs, 0);
  assert.deepEqual(statuses.at(-1), {
    phase: 'available',
    version: '0.2.0',
    currentVersion: '0.1.0',
    notes: 'Consent first'
  });
});

test('accepting an update starts one install and publishes byte progress', async () => {
  const { check, accept, emit, calls, statuses } = fixture();
  await check();
  const accepted = accept();
  emit({ event: 'started', data: { contentLength: 100 } });
  emit({ event: 'progress', data: { chunkLength: 25 } });
  await accepted;
  assert.equal(calls.installs, 1);
  assert.deepEqual(statuses.at(-1), {
    phase: 'downloading',
    version: '0.2.0',
    downloadedBytes: 25,
    totalBytes: 100
  });
});

test('a download without a reported size keeps its byte count through completion', async () => {
  const { check, accept, emit, statuses } = fixture();
  await check();
  const accepted = accept();
  emit({ event: 'started', data: { contentLength: null } });
  emit({ event: 'progress', data: { chunkLength: 25 } });
  emit({ event: 'finished' });
  await accepted;
  const status = statuses.at(-1);
  assert.equal(status?.phase, 'downloading');
  assert.equal(status.totalBytes, undefined);
  assert.equal(status.downloadedBytes, 25);
});

test('a failed install can be retried without bypassing consent', async () => {
  const { check, accept, calls, statuses } = fixture(() => offer, true);
  await check();
  await accept();
  assert.deepEqual(statuses.at(-1), { phase: 'error', message: 'Network interrupted' });
  await check();
  assert.equal(calls.checks, 2);
  assert.equal(calls.installs, 1);
  assert.equal(statuses.at(-1)?.phase, 'available');
});

test('concurrent checks and installs share work until the active operation completes', async () => {
  const { check, accept, calls, statuses, emit } = fixture();
  await accept();
  const checking = check();
  assert.equal(check(), checking);
  await checking;
  assert.equal(calls.installs, 0);
  const installing = accept();
  assert.equal(accept(), installing);
  assert.equal(check(), installing);
  emit({ event: 'started', data: { contentLength: 900 } });
  emit({ event: 'finished' });
  await installing;
  assert.deepEqual(statuses.at(-1), { phase: 'downloading', version: offer.version, downloadedBytes: 900, totalBytes: 900 });
});

test('checking again clears a previous offer and ignores late download progress', async () => {
  const updates: UpdateCheckResult[] = [offer, { status: 'upToDate' }];
  const { check, accept, calls, statuses, emit } = fixture(() => updates.shift()!);
  await check();
  await accept();
  await check();
  emit({ event: 'progress', data: { chunkLength: 25 } });
  await accept();
  assert.equal(calls.checks, 2);
  assert.equal(calls.installs, 1);
  assert.equal(statuses.at(-1), null);
});
