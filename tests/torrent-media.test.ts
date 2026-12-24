import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bufferedSecondsAhead,
  chooseVideoFile,
  formatBytes,
  inferPieceLength,
  normalizeTracks,
  readableTitle,
  releaseName,
  releasePage,
  torrentPieceRanges
} from '../src/lib/torrent/media.ts';
import { playbackSource } from '../src/lib/catalog/media.ts';
import type { CurrentTorrent, TorrentFile, TorrentStats } from '../src/lib/types.ts';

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
  assert.equal(readableTitle('[SubsPlease] Black_Torch.-.01.(1080p).mkv'), 'Black Torch - 01 (1080p)');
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

test('normalizes observed mpv tracks and drops entries without a usable integer id', () => {
  assert.deepEqual(normalizeTracks(null), []);
  assert.deepEqual(
    normalizeTracks([
      { id: 2, type: 'audio', lang: 'jpn', selected: true },
      { id: 'x', type: 'sub' },
      { id: 0, type: 'sub' },
      { id: 3, type: 'chapter' },
      null
    ]),
    [{ id: 2, type: 'audio', lang: 'jpn', title: undefined, codec: undefined, selected: true, external: false }]
  );
});

test('maps downloaded pieces onto the selected file timeline', () => {
  assert.equal(inferPieceLength(0, 10), 0);
  assert.equal(inferPieceLength(16 * 2 ** 20, 16), 2 ** 20);

  const files = [file('a.ass', 2 ** 20), file('b.mkv', 3 * 2 ** 20)];
  const torrent: CurrentTorrent = {
    id: 1,
    details: { info_hash: 'x', output_folder: '', files },
    video: files[1],
    fileId: 1
  };
  const stats = {
    total_bytes: 4 * 2 ** 20,
    pieces: [true, true, false, true]
  } as TorrentStats;
  const ranges = torrentPieceRanges(stats, torrent, 600);
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].start, 0);
  assert.ok(Math.abs(ranges[0].end - 100 / 3) < 1e-9);
  assert.ok(Math.abs(ranges[1].start - 200 / 3) < 1e-9);
  assert.equal(ranges[1].end, 100);
  assert.deepEqual(torrentPieceRanges(stats, torrent, 0), []);
});

test('measures the contiguous buffer ahead of the playback position', () => {
  const megabyte = 2 ** 20;
  const files = [file('a.ass', megabyte), file('b.mkv', 6 * megabyte)];
  const torrent: CurrentTorrent = {
    id: 1,
    details: { info_hash: 'x', output_folder: '', files },
    video: files[1],
    fileId: 1
  };
  const stats = (pieces: boolean[]) => ({ total_bytes: 7 * megabyte, pieces }) as TorrentStats;
  const gapped = stats([false, true, true, false, true, true, true]);

  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 0), 200);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 150), 50);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 250), 0);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 450), 150);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 600), 0);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 600, 900), 0);
  assert.equal(bufferedSecondsAhead(stats(Array(7).fill(true)), torrent, 600, 0), 600);

  assert.equal(bufferedSecondsAhead(null, torrent, 600, 0), null);
  assert.equal(bufferedSecondsAhead({ total_bytes: 7 * megabyte } as TorrentStats, torrent, 600, 0), null);
  assert.equal(bufferedSecondsAhead(gapped, null, 600, 0), null);
  assert.equal(bufferedSecondsAhead(gapped, torrent, 0, 0), null);
});

test('fallbacks try the same resolution first and then lower ones', () => {
  const download = (res: string, id: number, seeders: number) => ({
    res, torrent: '', seeders, releaseTitle: `Show ${res}p #${id}`,
    magnet: `magnet:?xt=urn:btih:${String(id).repeat(40)}&xs=${encodeURIComponent(`https://nyaa.si/download/${id}.torrent`)}`
  });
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
  assert.equal(releasePage(source), 'https://nyaa.si/view/1');
  assert.equal(releaseName({ magnet: 'magnet:?xt=urn:btih:x&dn=Named%20file', quality: '' }), 'Named file');
  assert.equal(releasePage({ magnet: 'magnet:?xs=https%3A%2F%2Fexample.com%2Fdownload%2F1.torrent', quality: '' }), undefined);
});
