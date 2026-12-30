import { catalogPreviewMode } from '$lib/backend/preview/catalog-fixtures';
import { previewPackHash, unavailablePackHash } from '$lib/backend/preview/releases';
import type { TorrentDetails } from '$lib/torrent/types';
import type { PreviewHandlers } from '$lib/backend/preview/types';

export const SINTEL_MAGNET =
  'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=wss%3A%2F%2Ftracker.openwebtorrent.com&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F';

const mockDetails: TorrentDetails = {
  id: 7,
  info_hash: '08ada5a7a6183aae1e09d831df6748d566095a10',
  name: 'Sintel — Open Movie',
  output_folder: 'StreamsPlease / media',
  files: [
    {
      name: 'Sintel.2010.1080p.mkv',
      components: ['Sintel.2010.1080p.mkv'],
      length: 1_294_727_168,
      included: true
    },
    {
      name: 'Sintel.en.ass',
      components: ['Sintel.en.ass'],
      length: 84_200,
      included: true
    }
  ]
};

const previewLinkHash = 'b'.repeat(40);
const previewLinkFiles = [
  { name: 'Big.Movie.2024.2160p.mkv', components: ['Big.Movie.2024.2160p.mkv'], length: 4_200_000_000, included: true }
];
let mockStartedAt = Date.now();
let mockFileId = 0;
let mockFiles = mockDetails.files ?? [];

function packDetails(episode?: string): TorrentDetails {
  if (!episode || !/^(?:0?[1-9]|1[0-2])$/.test(episode)) throw new Error('Choose an episode from this pack.');
  mockFileId = Number(episode) - 1;
  mockFiles = Array.from({ length: 12 }, (_, index) => {
    const name = `Fool Night - ${String(index + 1).padStart(2, '0')}.mkv`;
    return { name, components: [name], included: index === mockFileId, length: index === 10 ? 480_000_000 : 360_000_000 };
  });
  return { ...mockDetails, info_hash: previewPackHash, name: 'Fool Night', files: mockFiles };
}

function selectedDetails(source: string, episode?: string): TorrentDetails {
  if (source === 'magnet:?xt=urn:btih:' + unavailablePackHash && catalogPreviewMode() === 'index-retry') {
    throw new Error('No peers provided the file list in time. Try again or choose another release.');
  }
  if (source === 'magnet:?xt=urn:btih:' + previewLinkHash) {
    mockFiles = previewLinkFiles;
    return { ...mockDetails, info_hash: previewLinkHash, name: 'Big Movie', files: mockFiles };
  }
  if (source === 'magnet:?xt=urn:btih:' + previewPackHash) return packDetails(episode);
  return mockDetails;
}

function downloadedPieces(progress: number): boolean[] {
  const start = mockFiles.slice(0, mockFileId).reduce((sum, file) => sum + file.length, 0);
  const pieces = Math.ceil(mockFiles.reduce((sum, file) => sum + file.length, 0) / 2 ** 20);
  return Array.from({ length: pieces }, (_, index) =>
    index >= Math.floor(start / 2 ** 20) && index * 2 ** 20 < start + progress
  );
}

function liveStats() {
  return {
    download_speed: { mbps: 3.8, human_readable: '3.80 MiB/s' },
    upload_speed: { mbps: 0.21, human_readable: '0.21 MiB/s' },
    snapshot: { peer_stats: { live: 18, seen: 42, connecting: 3 } }
  };
}

export const torrentHandlers = {
  add_magnet: ({ magnet, episode }) => {
    if (!String(magnet ?? '').startsWith('magnet:?')) throw new Error('Enter a valid magnet link.');
    mockStartedAt = Date.now();
    mockFileId = 0;
    mockFiles = mockDetails.files ?? [];
    const details = selectedDetails(magnet.split('&')[0], episode);
    return { id: 7, details, output_folder: details.output_folder };
  },
  stream_url: ({ id, fileId }) => `http://127.0.0.1:42420/torrents/${id}/stream/${fileId}`,
  torrent_link: ({ link }) => {
    if (link.startsWith('magnet:?')) {
      const parameters = new URLSearchParams(link.slice(link.indexOf('?')));
      const infoHash = parameters.get('xt')?.match(/^urn:btih:([0-9a-f]{40})$/i)?.[1].toLowerCase();
      if (!infoHash) throw new Error('Enter a valid BitTorrent magnet link with a v1 info hash.');
      return { magnet: `magnet:?xt=urn:btih:${infoHash}`, infoHash, title: parameters.get('dn') ?? '' };
    }
    if (!link.startsWith('https://')) throw new Error('Enter a magnet link or an https link to a .torrent file.');
    return { magnet: `magnet:?xt=urn:btih:${previewLinkHash}`, infoHash: previewLinkHash, title: 'Big Movie' };
  },
  torrent_status: () => {
    const elapsed = (Date.now() - mockStartedAt) / 1000;
    const total = mockFiles[mockFileId].length;
    const progress = Math.min(total, mockFiles === previewLinkFiles ? elapsed * 90_000_000 : 92_000_000 + elapsed * 3_800_000);
    return {
      state: 'live',
      file_progress: mockFiles.map((_, index) => index === mockFileId ? progress : 0),
      progress_bytes: progress,
      uploaded_bytes: elapsed * 210_000,
      total_bytes: total,
      finished: progress === total,
      pieces: downloadedPieces(progress),
      live: liveStats()
    };
  },
  release_torrent: () => undefined
} satisfies Partial<PreviewHandlers>;
