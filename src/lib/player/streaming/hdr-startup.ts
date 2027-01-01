import { selectedFileProgress } from '$lib/player/streaming/lifecycle';
import type { EpisodePlaybackRequest, Phase } from '$lib/player/types';
import type { TorrentStats } from '$lib/torrent/types';

const START_LIMIT = 120_000;
const PEER_DISCOVERY = 12_000;

export function waitingForHdrPeers(stats: TorrentStats | null) {
  return stats?.state === 'live' && stats.live?.peers === 0 && !stats.live.download_speed.mbps &&
    !stats.live.fetched_bytes && !stats.finished && selectedFileProgress(stats) === 0;
}

export class HdrStartup {
  readonly backup: EpisodePlaybackRequest;
  private readonly deadline = Date.now() + START_LIMIT;
  private waitingSince?: number;

  constructor(backup: EpisodePlaybackRequest) {
    this.backup = backup;
  }

  remaining(phase: Phase, stats: TorrentStats | null): number {
    if (phase === 'error') return 0;
    const now = Date.now();
    if (phase === 'buffering' && waitingForHdrPeers(stats)) this.waitingSince ??= now;
    else this.waitingSince = undefined;
    const end = this.waitingSince === undefined ? this.deadline : this.waitingSince + PEER_DISCOVERY;
    return Math.max(0, Math.min(this.deadline, end) - now);
  }
}
