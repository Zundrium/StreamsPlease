import { START_BYTES, selectedFileProgress } from '$lib/player/streaming/lifecycle';
import { formatBytes } from '$lib/torrent/media';
import { formatUploadSpeed } from '$lib/torrent/seeding';
import type { TorrentStats } from '$lib/torrent/types';

export function loadingStage(stats: TorrentStats | null, metadata: boolean) {
  if (!metadata) return 'Getting the file list';
  if (!stats || stats.state === 'initializing') return 'Checking local files';
  if (stats.finished || selectedFileProgress(stats) >= START_BYTES) return 'Starting playback';
  if (stats.state === 'paused') return 'Download paused';
  const live = stats.live;
  if (live?.download_speed.mbps || (live?.peers && live.fetched_bytes)) return 'Buffering video';
  if (live?.peers) return 'Waiting for video data';
  if (live?.connecting_peers) return 'Connecting to peers';
  return 'Finding peers';
}

export function downloadRate(stats: TorrentStats | null) {
  if (!stats?.live) return {};
  const rate = stats.live.download_speed.mbps;
  const [digits, unit] = formatUploadSpeed(rate).split(' ');
  return { rate, digits, unit };
}

export function startupBuffer(stats: TorrentStats | null, size: number) {
  const target = Math.min(START_BYTES, size);
  const bytes = stats?.finished ? target : Math.min(selectedFileProgress(stats), target);
  const label = target ? `${formatBytes(bytes)} / ${formatBytes(target)}` : 'Waiting for metadata';
  return { bytes, target, label };
}

export function transferDetail(stats: TorrentStats | null) {
  if (!stats || stats.state === 'initializing') {
    return stats?.progress_bytes ? `${formatBytes(stats.progress_bytes)} scanned` : 'Checking for saved pieces';
  }
  if (stats.finished) return 'Video downloaded';
  const live = stats.live;
  if (!live) return 'Waiting for a connection';
  const received = live.fetched_bytes ? ` · ${formatBytes(live.fetched_bytes)} received` : '';
  return `${live.connecting_peers} connecting${received}`;
}
