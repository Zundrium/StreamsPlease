import type { Candidate, ReleaseSeries } from '$lib/torrent/releases/candidates';
import type { EpisodeRelease } from '$lib/catalog/types';

function downloadFor({ release, resolution, batch }: Candidate) {
  return {
    res: resolution,
    torrent: '',
    magnet: release.magnet,
    releaseTitle: release.title,
    seeders: release.seeders,
    batch
  };
}

type Download = ReturnType<typeof downloadFor>;

function addDownload(current: EpisodeRelease, download: Download): void {
  const { res, magnet, releaseTitle, seeders } = download;
  const primary = current.downloads.find((item) => item.res === res);
  if (!primary) {
    current.downloads.push({ ...download });
    return;
  }
  if (seeders <= 0 || primary.magnet === magnet) return;
  const others = primary.alternates ??= [];
  if (others.length < 3 && !others.some((item) => item.magnet === magnet)) {
    others.push({ magnet, quality: res, releaseTitle, seeders });
  }
}

function episode(show: string, date: string, number: number, download: Download): EpisodeRelease {
  return {
    show, time: date, release_date: date,
    episode: String(number).padStart(2, '0'), downloads: [{ ...download }]
  };
}

export function buildEpisodes(series: ReleaseSeries, matches: Candidate[]): EpisodeRelease[] {
  const episodes = new Map<number, EpisodeRelease>();
  for (const match of matches) {
    const timestamp = Date.parse(match.release.publishedAt);
    const date = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
    const download = downloadFor(match);
    for (const number of match.numbers) {
      const current = episodes.get(number);
      if (current) addDownload(current, download);
      else episodes.set(number, episode(series.title, date, number, download));
    }
  }
  return [...episodes.values()];
}
