import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bufferedSecondsAhead,
  chooseVideoFile,
  formatBytes,
  inferPieceLength,
  readableTitle,
  releaseName,
  releasePage,
  torrentPieceRanges
} from '$lib/torrent/media';
import { playbackSource } from '$lib/catalog/media';
import type { CurrentTorrent, TorrentFile, TorrentStats } from '$lib/torrent/types';

function file(name: string, length: number): TorrentFile {
  return { name, components: [name], length, included: true };
}

test('chooses the largest supported video file and ignores subtitles', () => {
  const files = [file('show.en.ass', 90_000), file('sample.mp4', 5_000), file('Show.MKV', 900_000)];
  assert.deepEqual(chooseVideoFile(files), { file: files[2], fileId: 2 });
  assert.equal(chooseVideoFile([file('notes.txt', 10)]), undefined);
  assert.equal(chooseVideoFile(undefined), undefined);
});

test('formats byte counts and release file names for display', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(Number.NaN), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1_294_727_168), '1.21 GB');
  assert.equal(readableTitle('[Example] Black_Torch.-.01.(1080p).mkv'), 'Black Torch - 01 (1080p)');
});

test('maps selected-episode statistics against all piece offsets in the original pack', () => {
  const piece = 2 ** 20;
  const files = [{ ...file('01.mkv', 6 * piece), included: false }, file('02.mkv', 2 * piece)];
  const torrent: CurrentTorrent = {
    id: 1, details: { info_hash: 'x', output_folder: '', files }, video: files[1], fileId: 1
  };
  const stats = { total_bytes: 2 * piece, pieces: [false, false, false, false, false, false, true, false] } as TorrentStats;
  assert.equal(bufferedSecondsAhead(stats, torrent, 120, 0), 60);
  assert.deepEqual(torrentPieceRanges(stats, torrent, 120), [{ start: 0, end: 50 }]);
  assert.equal(chooseVideoFile([files[0], file('empty.mp4', 0)]), undefined);
});

function subtitledVideo(videoMiB: number): CurrentTorrent {
  const files = [file('a.ass', 2 ** 20), file('b.mkv', videoMiB * 2 ** 20)];
  return {
    id: 1,
    details: { info_hash: 'x', output_folder: '', files },
    video: files[1],
    fileId: 1
  };
}

function downloadStats(pieces: boolean[]): TorrentStats {
  return { total_bytes: pieces.length * 2 ** 20, pieces } as TorrentStats;
}

test('a paused torrent with null native fields still reports cached pieces', () => {
  const torrent = subtitledVideo(3);
  torrent.details.name = null;
  const stats: TorrentStats = {
    state: 'paused', error: null, live: null, finished: false,
    file_progress: [0, 2 ** 20], progress_bytes: 2 ** 20, uploaded_bytes: 0,
    total_bytes: torrent.video.length, pieces: [false, true, false, false]
  };
  assert.equal(bufferedSecondsAhead(stats, torrent, 120, 0), 40);
});

test('maps downloaded pieces onto the selected file timeline', () => {
  assert.equal(inferPieceLength(0, 10), 0);
  assert.equal(inferPieceLength(16 * 2 ** 20, 16), 2 ** 20);
  const torrent = subtitledVideo(3);
  const stats = downloadStats([true, true, false, true]);
  const ranges = torrentPieceRanges(stats, torrent, 600);
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].start, 0);
  assert.ok(Math.abs(ranges[0].end - 100 / 3) < 1e-9);
  assert.ok(Math.abs(ranges[1].start - 200 / 3) < 1e-9);
  assert.equal(ranges[1].end, 100);
  assert.deepEqual(torrentPieceRanges(stats, torrent, 0), []);
});

test('measures the contiguous buffer ahead of the playback position', () => {
  const torrent = subtitledVideo(6);
  const gapped = downloadStats([false, true, true, false, true, true, true]);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 0), 200);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 150), 50);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 250), 0);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 450), 150);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 600), 0);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 900), 0);
  assert.equal(bufferedSecondsAhead(downloadStats(Array(7).fill(true)), torrent, 600, 0), 600);
});

test('missing statistics and invalid duration have no buffer estimate', () => {
  const torrent = subtitledVideo(6);
  const gapped = downloadStats([false, true, true, false, true, true, true]);
  assert.equal(bufferedSecondsAhead(null, torrent, 600, 0), null);
  assert.equal(bufferedSecondsAhead({ total_bytes: 7 * 2 ** 20 } as TorrentStats, torrent, 600, 0), null);
  assert.equal(bufferedSecondsAhead(gapped, null, 600, 0), null);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 0, 0), null);
});

function download(res: string, id: number, seeders: number) {
  return {
    res, torrent: '', seeders, releaseTitle: `Show ${res}p #${id}`,
    magnet: `magnet:?xt=urn:btih:${String(id).repeat(40)}&xs=${encodeURIComponent(`https://example.com/download/${id}.torrent`)}`
  };
}

test('fallbacks try the same resolution first and then lower ones', () => {
  const chosen = {
    ...download('720', 1, 9),
    alternates: [{ magnet: 'magnet:?second', quality: '720' }]
  };
  const source = playbackSource({
    time: '', release_date: '', show: 'Show', episode: '01',
    downloads: [download('480', 3, 2), download('1080', 2, 50), chosen]
  }, chosen);
  assert.equal(source.quality, '720');
  assert.deepEqual(source.alternates?.map(({ quality }) => quality), ['720', '480']);
  assert.equal(releaseName(source), 'Show 720p #1');
});

test('release labels decode the magnet name and pages come from the configured provider', async () => {
  assert.equal(releaseName({ magnet: 'magnet:?xt=urn:btih:x&dn=Named%20file', quality: '' }), 'Named file');
  const known = `magnet:?xt=urn:btih:${'f'.repeat(40)}&xs=${encodeURIComponent('https://example.com/download/123456.torrent')}`;
  assert.equal(await releasePage({ magnet: known, quality: '' }), 'https://example.com/view/123456');
  assert.equal(await releasePage({ magnet: known.replace('123456', '9'), quality: '' }), null);
  assert.equal(await releasePage({ magnet: 'magnet:?xt=urn:btih:x', quality: '' }), null);
});
