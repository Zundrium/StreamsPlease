import { callBackend } from '$lib/backend/invoke';
import { cleanTitle, type RoomMedia } from '$lib/room/protocol';
import type { CurrentTorrent, TorrentFile, TorrentLink, TorrentSource, TorrentStats } from '$lib/torrent/types';

function magnetParameter(magnet: string, name: string): string | null {
  return new URLSearchParams(magnet.slice(magnet.indexOf('?'))).get(name);
}

export function releaseName({ releaseTitle, magnet }: TorrentSource): string {
  return releaseTitle || magnetParameter(magnet, 'dn') || '';
}

export async function releasePage({ magnet }: TorrentSource): Promise<string | null> {
  if (!magnetParameter(magnet, 'xs')) return null;
  return callBackend('provider_release_page', { magnet }).catch(() => null);
}

export function openRelease({ magnet }: TorrentSource): Promise<null> {
  return callBackend('provider_open_release', { magnet });
}

const LINK_SLUG = /^torrent-[0-9a-f]{40}$/;

export function linkMedia({ magnet, infoHash, title }: TorrentLink): RoomMedia {
  return {
    magnet, title: cleanTitle(title) || 'Shared video', episode: '', slug: `torrent-${infoHash}`, imageUrl: '', quality: ''
  };
}

export function isTorrentLink({ slug }: Pick<RoomMedia, 'slug'>): boolean {
  return LINK_SLUG.test(slug);
}

export function mediaLabel({ title, episode }: Pick<RoomMedia, 'title' | 'episode'>): string {
  return episode ? `${title} · Episode ${episode}` : title;
}

export type PlaybackBufferRange = {
  start: number;
  end: number;
};

export const VIDEO_EXTENSIONS = ['.mkv', '.mk3d', '.mp4', '.m4v', '.mov', '.webm', '.avi', '.ts', '.m2ts'];

export function chooseVideoFile(
  files: readonly TorrentFile[] | undefined
): { file: TorrentFile; fileId: number } | undefined {
  return (files ?? [])
    .map((file, fileId) => ({ file, fileId }))
    .filter(({ file }) => file.included && file.length > 0 &&
      VIDEO_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension))
    )
    .sort((left, right) => right.file.length - left.file.length)[0];
}

export function formatBytes(bytes = 0): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index > 2 ? 2 : index > 0 ? 1 : 0)} ${units[index]}`;
}

export function readableTitle(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferPieceLength(totalBytes: number, pieceSlots: number): number {
  if (totalBytes <= 0 || pieceSlots <= 0) return 0;
  for (let exponent = 14; exponent <= 26; exponent += 1) {
    const candidate = 2 ** exponent;
    const actualPieces = Math.ceil(totalBytes / candidate);
    if (actualPieces <= pieceSlots && pieceSlots - actualPieces < 8) return candidate;
  }
  return totalBytes / pieceSlots;
}

type VideoPieceSpan = {
  pieces: boolean[];
  pieceLength: number;
  fileStart: number;
  fileEnd: number;
  fileLength: number;
  firstPiece: number;
  lastPiece: number;
};

function fileBytes(files: TorrentFile[]): number {
  return files.reduce((sum, file) => sum + file.length, 0);
}

function videoPieceSpan(stats: TorrentStats | null, torrent: CurrentTorrent | null): VideoPieceSpan | null {
  const pieces = stats?.pieces;
  const files = torrent?.details.files;
  if (!pieces?.length || !torrent || !files?.length) return null;
  const pieceLength = inferPieceLength(fileBytes(files), pieces.length);
  const fileLength = torrent.video.length;
  if (pieceLength <= 0 || fileLength <= 0) return null;
  const fileStart = fileBytes(files.slice(0, torrent.fileId));
  return pieceSpan(pieces, pieceLength, fileStart, fileLength);
}

function pieceSpan(pieces: boolean[], pieceLength: number, fileStart: number, fileLength: number): VideoPieceSpan {
  const fileEnd = fileStart + fileLength;
  return {
    pieces,
    pieceLength,
    fileStart,
    fileEnd,
    fileLength,
    firstPiece: Math.max(0, Math.floor(fileStart / pieceLength)),
    lastPiece: Math.min(pieces.length - 1, Math.ceil(fileEnd / pieceLength) - 1)
  };
}

export function bufferedSecondsAhead(
  torrentStats: TorrentStats | null,
  torrent: CurrentTorrent | null,
  duration: number,
  position: number
): number | null {
  const span = videoPieceSpan(torrentStats, torrent);
  if (!span || duration <= 0) return null;
  const fraction = Math.max(0, Math.min(1, position / duration));
  const positionByte = span.fileStart + fraction * span.fileLength;
  const available = Math.max(0, bufferedEnd(span, positionByte) - positionByte);
  return (available / span.fileLength) * duration;
}

function bufferedEnd(span: VideoPieceSpan, positionByte: number): number {
  const { pieces, pieceLength, fileEnd, lastPiece } = span;
  let index = Math.min(lastPiece, Math.floor(positionByte / pieceLength));
  while (index <= lastPiece && pieces[index]) index += 1;
  return Math.min(fileEnd, index * pieceLength);
}

function pieceRange(span: VideoPieceSpan, index: number): PlaybackBufferRange {
  const { pieceLength, fileStart, fileEnd, fileLength } = span;
  const startByte = Math.max(fileStart, index * pieceLength);
  const endByte = Math.min(fileEnd, (index + 1) * pieceLength);
  return {
    start: ((startByte - fileStart) / fileLength) * 100,
    end: ((endByte - fileStart) / fileLength) * 100
  };
}

function appendRange(ranges: PlaybackBufferRange[], range: PlaybackBufferRange, gap: number): void {
  const previous = ranges[ranges.length - 1];
  if (previous && range.start <= previous.end + gap) {
    previous.end = Math.max(previous.end, range.end);
  } else {
    ranges.push(range);
  }
}

export function torrentPieceRanges(
  torrentStats: TorrentStats | null,
  torrent: CurrentTorrent | null,
  duration: number
): PlaybackBufferRange[] {
  const span = videoPieceSpan(torrentStats, torrent);
  if (!span || duration <= 0) return [];
  const visualMergeGap = Math.min(0.5, Math.max(0.12, (span.pieceLength / span.fileLength) * 100 * 2));
  const ranges: PlaybackBufferRange[] = [];
  for (let index = span.firstPiece; index <= span.lastPiece; index += 1) {
    if (span.pieces[index]) appendRange(ranges, pieceRange(span, index), visualMergeGap);
  }
  return ranges;
}
