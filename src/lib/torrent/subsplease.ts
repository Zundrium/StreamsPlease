import type { SubsPleaseRelease, SubsPleaseShowResponse } from '$lib/types';

export function subsPleaseReleases(details: SubsPleaseShowResponse): SubsPleaseRelease[] {
  const releases = Object.values(details.episode);
  for (const batch of Object.values(details.batch)) {
    const range = /^(\d{1,4})\s*[-~]\s*(\d{1,4})$/.exec(batch.episode);
    if (!range) continue;
    const first = Number(range[1]);
    const last = Number(range[2]);
    if (first < 1 || last < first || last - first >= 500 || (details.episode_count && last > details.episode_count)) continue;
    const downloads = batch.downloads.map((download) => ({ ...download, batch: true }));
    for (let number = first; number <= last; number++) {
      releases.push({ ...batch, episode: String(number).padStart(2, '0'), downloads });
    }
  }
  return releases;
}
