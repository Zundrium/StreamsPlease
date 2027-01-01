import assert from 'node:assert/strict';
import test from 'node:test';
import { START_BYTES } from '$lib/player/streaming/lifecycle';
import { downloadRate, loadingStage, startupBuffer, transferDetail } from '$lib/player/streaming/loading';
import { displayRelease } from '$lib/torrent/media';
import type { CurrentTorrent, TorrentStats } from '$lib/torrent/types';

const transfer = { peers: 0, seen_peers: 7, connecting_peers: 0, download_speed: { mbps: 0 }, fetched_bytes: 0 };
const live: TorrentStats = {
  state: 'live', file_bytes: 0, progress_bytes: 4 * START_BYTES,
  piece_count: 70, piece_ranges: [], finished: false, live: transfer
};

test('initial startup differentiates missing stats, discovery, connections, data and the playback gate', () => {
  assert.equal(loadingStage(null, false), 'Getting the file list');
  assert.equal(loadingStage(null, true), 'Checking local files');
  assert.equal(loadingStage(live, true), 'Finding peers');
  const connecting = { ...live, live: { ...transfer, connecting_peers: 3 } };
  assert.equal(loadingStage(connecting, true), 'Connecting to peers');
  const peers = { ...live, live: { ...transfer, peers: 1 } };
  assert.equal(loadingStage(peers, true), 'Waiting for video data');
  const fetching = { ...peers, live: { ...peers.live, fetched_bytes: 1024 } };
  assert.equal(loadingStage(fetching, true), 'Buffering video');
  assert.equal(transferDetail(fetching), '0 connecting · 1.0 KB received');
  assert.equal(loadingStage({ ...live, file_bytes: START_BYTES }, true), 'Starting playback');
});

test('local scan progress stays separate from the startup buffer', () => {
  const checking: TorrentStats = { ...live, state: 'initializing', file_bytes: null, live: null };
  assert.equal(loadingStage(checking, true), 'Checking local files');
  assert.equal(startupBuffer(checking, 100 * START_BYTES).bytes, 0);
  assert.equal(transferDetail({ ...checking, progress_bytes: 0 }), 'Checking for saved pieces');
  assert.equal(transferDetail(checking), '4.0 MB scanned');
});

test('the startup buffer only counts verified progress for the selected file and caps tiny videos', () => {
  assert.equal(startupBuffer(null, 0).target, 0);
  assert.equal(startupBuffer(live, START_BYTES * 100).bytes, 0);
  const half = startupBuffer({ ...live, file_bytes: START_BYTES / 2 }, START_BYTES * 100);
  assert.equal(half.bytes / half.target, 0.5);
  assert.equal(startupBuffer({ ...live, finished: true }, 50).bytes, 50);
  assert.equal(startupBuffer({ ...live, file_bytes: 3 * START_BYTES }, 4 * START_BYTES).bytes, START_BYTES);
});

test('unknown, zero and nonzero speeds remain distinct and rolling direction uses the original rate', () => {
  assert.deepEqual(downloadRate(null), {});
  assert.deepEqual(downloadRate(live), { rate: 0, digits: '0', unit: 'KiB/s' });
  const speed = (mbps: number) => downloadRate({ ...live, live: { ...transfer, download_speed: { mbps } } });
  assert.deepEqual(speed(0.5), { rate: 0.5, digits: '512', unit: 'KiB/s' });
  assert.deepEqual(speed(1.25), { rate: 1.25, digits: '1.25', unit: 'MiB/s' });
});

test('the loader identifies the release before metadata without displaying tracker URLs', () => {
  const magnet = 'magnet:?xt=urn:btih:' + 'b'.repeat(40) + '&tr=https://example.com/tracker';
  const source = { magnet, title: 'Show', quality: '1080' };
  const torrent: CurrentTorrent = {
    id: 2, fileId: 0, details: { info_hash: '', output_folder: '', name: 'Pack' },
    video: { components: [], included: true, length: 42, name: 'Show.mkv' }
  };
  assert.equal(displayRelease(source, null), 'Show · bbbbbbbb…');
  assert.equal(displayRelease(source, torrent), 'Pack');
  torrent.details.name = '';
  assert.equal(displayRelease(source, torrent), 'Show.mkv');
  assert.equal(displayRelease({ ...source, magnet: magnet + '&dn=Show+%26+friends' }, torrent), 'Show & friends');
  assert.equal(displayRelease({ ...source, releaseTitle: ' Show.1080p ' }, null), 'Show.1080p');
});
