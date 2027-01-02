import assert from 'node:assert/strict';
import test from 'node:test';
import { callPreviewBackend } from '$lib/backend/preview/handlers';

test('preview profile revisions prevent a stale write and disconnect invalidates access', async () => {
  const profile = { id: 'preview', device: null };
  const initial = JSON.stringify({ id: profile.id, revision: 1 });
  const contents = JSON.stringify({ id: profile.id, revision: 2 });
  const link = await callPreviewBackend('profile_select', { initial });
  assert.equal(link?.id, profile.id);
  const { revision: expected } = await callPreviewBackend('profile_read', profile);
  assert.equal(await callPreviewBackend('profile_write', { ...profile, expected, contents }), true);
  assert.equal(await callPreviewBackend('profile_write', { ...profile, expected, contents: initial }), false);
  assert.equal((await callPreviewBackend('profile_read', profile))?.contents, contents);
  await callPreviewBackend('profile_disconnect');
  await assert.rejects(callPreviewBackend('profile_read', profile), /disconnected/);
});

test('preview transfer speeds reflect seeding controls and reject invalid limits', async () => {
  await assert.rejects(callPreviewBackend('set_seeding_target_ratio', { ratio: 0.1 }), /ratio/);
  const updated = await callPreviewBackend('set_seeding_target_ratio', { ratio: 2.333 });
  assert.equal(updated.targetRatio, 2.33);
  await assert.rejects(callPreviewBackend('set_seeding_upload_limit', { bytesPerSecond: 63 * 1024 }), /limit/);
  const limited = await callPreviewBackend('set_seeding_upload_limit', { bytesPerSecond: 64 * 1024 });
  assert.equal(limited.uploadLimitBps, 64 * 1024);
  assert.equal((await callPreviewBackend('transfer_speeds')).uploadMbps, 64 / 1024);
});

test('preview cache totals reflect episode removal and reject stale removals', async () => {
  const original = await callPreviewBackend('seeding_overview');
  assert.equal(original.cacheLimitBytes, 60 * 1024 ** 3);
  const { infoHash, sizeBytes } = original.episodes[0];
  await callPreviewBackend('remove_torrent', { infoHash });
  await assert.rejects(callPreviewBackend('remove_torrent', { infoHash }), /no longer cached/);
  const remaining = await callPreviewBackend('seeding_overview');
  assert.equal(remaining.cacheUsedBytes, original.cacheUsedBytes - sizeBytes);
  assert.equal(remaining.episodes.some((episode) => episode.infoHash === infoHash), false);
});

test('a pasted preview link opens the linked file with a loopback stream URL', async () => {
  await assert.rejects(callPreviewBackend('torrent_link', { link: 'file:///local.torrent' }), /https/);
  const link = await callPreviewBackend('torrent_link', { link: 'https://example.org/movie.torrent' });
  const torrent = await callPreviewBackend('add_magnet', { magnet: link.magnet });
  assert.ok(torrent?.id !== undefined);
  const { details, id } = torrent;
  assert.equal(details.name, link.title);
  assert.equal(details.info_hash, link.infoHash);
  const status = await callPreviewBackend('torrent_status', { id, fileId: 0 });
  assert.equal(status.piece_count, Math.ceil(details.files![0].length / 2 ** 20));
  assert.equal(status.file_bytes, status.progress_bytes);
  const stream = new URL(await callPreviewBackend('stream_url', { id, fileId: 0 }));
  assert.equal(stream.hostname, '127.0.0.1');
  assert.equal(stream.pathname, '/torrents/' + id + '/stream/0');
});
