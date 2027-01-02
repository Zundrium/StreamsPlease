import { catalogPreviewMode } from '$lib/backend/preview/catalog-fixtures';
import { previewFilms, previewPackHash, unavailablePackHash } from '$lib/backend/preview/releases';
import { scenario } from '$lib/backend/preview/nearby';
import { loadingSample } from '$lib/backend/preview/loading';
import { PREVIEW_DURATION, slowDownload } from '$lib/backend/preview/playback';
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

function filmDetails(film: typeof previewFilms[number]): TorrentDetails {
  if (film === previewFilms[0] && scenario('hdrPeers') === 'offline') throw new Error('No peers provided the file list.');
  const name = film.title + '.mkv';
  mockFiles = [{ name, components: [name], length: 1_200_000_000, included: true }];
  return { ...mockDetails, info_hash: film.infoHash, name: film.title, files: mockFiles };
}

function selectedDetails(source: string, episode?: string): TorrentDetails {
  const film = previewFilms.find(item => source === 'magnet:?xt=urn:btih:' + item.infoHash);
  if (film && scenario('hdr') === '1') return filmDetails(film);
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

function downloadedPieces(progress: number) {
  const start = mockFiles.slice(0, mockFileId).reduce((sum, file) => sum + file.length, 0);
  return {
    piece_count: Math.ceil(mockFiles.reduce((sum, file) => sum + file.length, 0) / 2 ** 20),
    piece_ranges: progress ? [Math.floor(start / 2 ** 20), Math.ceil((start + progress) / 2 ** 20)] : []
  };
}

function liveStats(fetched_bytes: number) {
  return {
    download_speed: { mbps: 3.8, human_readable: '3.80 MiB/s' },
    peers: 18, seen_peers: 42, connecting_peers: 2, fetched_bytes
  };
}

function slowStats(elapsed: number, total: number) {
  const slow = slowDownload();
  if (!slow) return;
  const verified = total * slow.seconds / PREVIEW_DURATION + elapsed * slow.mbps * 2 ** 20;
  const download_speed = { mbps: slow.mbps, human_readable: `${slow.mbps.toFixed(2)} MiB/s` };
  return { verified, live: { ...liveStats(verified), download_speed, peers: 2 } };
}

function status(fileId: number) {
  const elapsed = (Date.now() - mockStartedAt) / 1000;
  const total = mockFiles[mockFileId].length;
  const sample = slowStats(elapsed, total) ?? loadingSample(elapsed, scenario('loading'));
  const bytes = mockFiles === previewLinkFiles ? elapsed * 90_000_000 : 92_000_000 + elapsed * 3_800_000;
  const progress = Math.min(total, sample?.verified ?? bytes);
  return {
    state: 'live' as const, file_bytes: fileId === mockFileId ? progress : 0,
    progress_bytes: progress, finished: progress === total, ...downloadedPieces(progress),
    live: sample?.live ?? liveStats(progress)
  };
}

let cancelled: number | undefined;

export const torrentHandlers = {
  cancel_magnet: ({ requestId }) => { cancelled = requestId; },
  add_magnet: ({ magnet, episode, requestId }) => {
    if (!String(magnet ?? '').startsWith('magnet:?')) throw new Error('Enter a valid magnet link.');
    if (requestId !== undefined && cancelled === requestId) throw new Error('Release lookup cancelled.');
    const unavailable = magnet.split('&')[0] === 'magnet:?xt=urn:btih:' + unavailablePackHash && catalogPreviewMode() === 'index-retry';
    if (requestId !== undefined && (scenario('loading') === 'metadata' || unavailable)) return null;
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
      const title = parameters.get('dn') ?? '';
      const name = title ? '&dn=' + encodeURIComponent(title) : '';
      return { magnet: `magnet:?xt=urn:btih:${infoHash}${name}`, infoHash, title };
    }
    if (!link.startsWith('https://')) throw new Error('Enter a magnet link or an https link to a .torrent file.');
    return { magnet: `magnet:?xt=urn:btih:${previewLinkHash}`, infoHash: previewLinkHash, title: 'Big Movie' };
  },
  torrent_status: ({ fileId }) => status(fileId),
  release_torrent: () => undefined,
  reconnect_torrent: () => undefined
} satisfies Partial<PreviewHandlers>;
