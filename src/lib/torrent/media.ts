import { callBackend } from '$lib/backend/invoke';
import type { ReleaseDownload } from '$lib/catalog/types';
import { cleanTitle, type RoomMedia } from '$lib/room/protocol';
import type { CurrentTorrent, TorrentFile, TorrentLink, TorrentSource, TorrentStats } from '$lib/torrent/types';

function magnetParameter(magnet: string, name: string): string | null {
  return new URLSearchParams(magnet.slice(magnet.indexOf('?'))).get(name);
}

export function releaseName({ releaseTitle, magnet }: TorrentSource | ReleaseDownload): string {
  return releaseTitle?.trim() || magnetParameter(magnet, 'dn')?.trim() || '';
}

export function displayRelease(source: TorrentSource & { title: string }, current: CurrentTorrent | null) {
  const name = releaseName(source) || current?.details.name?.trim() || current?.video.name.trim();
  if (name) return name;
  const hash = magnetParameter(source.magnet, 'xt')?.match(/^urn:btih:([a-z0-9]{8})/i)?.[1];
  return hash ? `${source.title} · ${hash}…` : source.title;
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
  pieceRanges: number[];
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
  const files = torrent?.details.files;
  if (!stats?.piece_count || !torrent || !files?.length) return null;
  const pieceLength = inferPieceLength(fileBytes(files), stats.piece_count);
  const fileLength = torrent.video.length;
  if (pieceLength <= 0 || fileLength <= 0) return null;
  const fileStart = fileBytes(files.slice(0, torrent.fileId));
  return pieceSpan(stats, pieceLength, fileStart, fileLength);
}

function pieceSpan(stats: TorrentStats, pieceLength: number, fileStart: number, fileLength: number): VideoPieceSpan {
  const fileEnd = fileStart + fileLength;
  return {
    pieceRanges: stats.piece_ranges,
    pieceLength,
    fileStart,
    fileEnd,
    fileLength,
    firstPiece: Math.max(0, Math.floor(fileStart / pieceLength)),
    lastPiece: Math.min(stats.piece_count - 1, Math.ceil(fileEnd / pieceLength) - 1)
  };
}

export function videoDownloaded(stats: TorrentStats | null, torrent: CurrentTorrent | null): boolean {
  return Boolean(torrent && stats && (stats.finished || (stats.file_bytes ?? 0) >= torrent.video.length));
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
  const { pieceRanges, pieceLength, fileEnd, lastPiece } = span;
  const index = Math.min(lastPiece, Math.floor(positionByte / pieceLength));
  for (let at = 0; at < pieceRanges.length && pieceRanges[at] <= index; at += 2) {
    if (index < pieceRanges[at + 1]) return Math.min(fileEnd, pieceRanges[at + 1] * pieceLength);
  }
  return Math.min(fileEnd, index * pieceLength);
}

function pieceRange(span: VideoPieceSpan, first: number, end: number): PlaybackBufferRange {
  const { pieceLength, fileStart, fileEnd, fileLength } = span;
  const startByte = Math.max(fileStart, first * pieceLength);
  const endByte = Math.min(fileEnd, end * pieceLength);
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
  stats: TorrentStats | null, torrent: CurrentTorrent | null, duration: number
): PlaybackBufferRange[] {
  const span = videoPieceSpan(stats, torrent);
  if (!span || duration <= 0) return [];
  const visualMergeGap = Math.min(0.5, Math.max(0.12, (span.pieceLength / span.fileLength) * 100 * 2));
  const ranges: PlaybackBufferRange[] = [];
  const { firstPiece, lastPiece, pieceRanges } = span;
  for (let at = 0; at < pieceRanges.length; at += 2) {
    const first = Math.max(firstPiece, pieceRanges[at]);
    const end = Math.min(lastPiece + 1, pieceRanges[at + 1]);
    if (first < end) appendRange(ranges, pieceRange(span, first, end), visualMergeGap);
  }
  return ranges;
}
