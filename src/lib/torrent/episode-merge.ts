import type { ReleaseDownload, EpisodeRelease, ShowDetails } from '$lib/catalog/types';
import type { TorrentProviderId } from '$lib/torrent/types';

export type Episodes = ShowDetails['episode'];
export type EpisodeSources = Partial<Record<TorrentProviderId, EpisodeRelease[]>>;

export function episodeKey(value: string): string {
  return /^\d+(?:\.\d+)?$/.test(value) ? String(Number(value)) : value;
}

function validDownload({ magnet }: ReleaseDownload): boolean {
  return magnet.length <= 32_768 && /^magnet:\?xt=urn:btih:(?:[\da-f]{40}|[a-z2-7]{32})(?:&|$)/i.test(magnet);
}

function addRelease(
  episodes: Map<string, EpisodeRelease>,
  labels: Map<string, string>,
  provider: TorrentProviderId,
  release: EpisodeRelease,
  skipUnseeded: boolean
): void {
  if (!release.episode.trim() || release.episode.length > 16 || /[\u0000-\u001f\u007f]/.test(release.episode)) return;
  const key = episodeKey(release.episode);
  if (episodes.has(key)) return;
  const downloads = release.downloads.filter(item => (!skipUnseeded || item.seeders !== 0) && validDownload(item));
  if (!downloads.length) return;
  episodes.set(key, { ...release, provider, episode: labels.get(key) ?? release.episode, downloads });
}

export function mergeEpisodes(
  order: readonly TorrentProviderId[],
  sources: EpisodeSources,
  previous: readonly string[] = [],
  skipUnseeded = false
): Episodes {
  const labels = new Map(previous.map((episode) => [episodeKey(episode), episode]));
  const episodes = new Map<string, EpisodeRelease>();
  for (const provider of order) {
    for (const release of sources[provider] ?? []) addRelease(episodes, labels, provider, release, skipUnseeded);
  }
  return Object.fromEntries(episodes);
}

export function complete(episodes: Episodes, count?: number): boolean {
  if (!count || count > Object.keys(episodes).length) return false;
  for (let episode = 1; episode <= count; episode++) {
    if (!episodes[String(episode)]) return false;
  }
  return true;
}
