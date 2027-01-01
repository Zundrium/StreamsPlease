import type { VideoMarginRatio } from 'tauri-plugin-libmpv-api';
import { delay } from '$lib/async/polling';
import type { MpvCommands, MpvSession } from '$lib/player/mpv/client';
import { matchesMediaPath } from '$lib/player/mpv/media-path';
import type { CurrentTorrent } from '$lib/torrent/types';

export type EpisodeStreamDeps = {
  mpv: MpvSession;
  streamUrl: (torrent: CurrentTorrent) => Promise<string>;
  isActive: () => boolean;
  isReady: () => boolean;
  waitForVideo?: boolean;
  waitForData?: () => boolean;
  markReady: () => void;
  margins: () => VideoMarginRatio | null;
  resumeAt: () => number;
  startPaused: () => boolean;
  livePeers: () => number;
  startTimeoutMs: number;
  probeIntervalMs: number;
};

export function episodeMediaUrl(streamUrl: string, torrent: CurrentTorrent): string {
  return `${streamUrl}/${encodeURIComponent(torrent.video.name)}`;
}

export function resumeOptions(seconds: number): string | undefined {
  const start = Math.floor(seconds);
  return start > 0 ? `start=${start}` : undefined;
}

export async function openEpisodeStream(torrent: CurrentTorrent, deps: EpisodeStreamDeps): Promise<void> {
  if (!deps.isActive()) return;
  const streamUrl = await deps.streamUrl(torrent);
  if (!deps.isActive()) return;
  const url = episodeMediaUrl(streamUrl, torrent);
  const options = resumeOptions(deps.resumeAt());
  await deps.mpv.run(player => loadEpisode(player, deps, url, options));
  if (deps.isActive()) await waitForPlaybackStart(streamUrl, deps);
}

async function loadEpisode(mpv: MpvCommands, deps: EpisodeStreamDeps, url: string, options?: string) {
  if (!deps.isActive()) return;
  const margins = deps.margins();
  if (margins) await mpv.setMargins(margins);
  if (!deps.isActive()) return;
  await mpv.loadFile(url, options);
  if (deps.isActive()) await mpv.setFlag('pause', deps.startPaused());
}

async function waitForPlaybackStart(streamUrl: string, deps: EpisodeStreamDeps): Promise<void> {
  const deadline = Date.now() + deps.startTimeoutMs;
  const mpv = deps.mpv.commands;
  let verifiedPath = false;
  while (deps.isActive() && Date.now() < deadline) {
    if (deps.isReady()) return;
    if (!deps.waitForVideo && !verifiedPath) verifiedPath = matchesMediaPath(await mpv.readPath().catch(() => null), streamUrl);
    if (!deps.isActive()) return;
    if (verifiedPath && await hasPlaybackTime(mpv, deps) && deps.isActive()) return deps.markReady();
    if (deps.isActive()) await delay(deps.probeIntervalMs);
  }
  if (deps.isActive() && !deps.isReady() && !deps.waitForData?.()) throw startTimeout(deps.livePeers());
}

async function hasPlaybackTime(mpv: MpvCommands, deps: EpisodeStreamDeps) {
  const pausedForCache = await mpv.readPausedForCache().catch(() => true);
  if (pausedForCache !== false || !deps.isActive()) return false;
  const time = await mpv.readTimePosition().catch(() => null);
  return typeof time === 'number' && Number.isFinite(time);
}

function startTimeout(livePeers: number) {
  return new Error(livePeers === 0
    ? 'There are no reachable peers for this torrent yet.'
    : 'mpv did not receive a playable video segment in time.');
}
