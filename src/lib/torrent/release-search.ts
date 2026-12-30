import { validSearchQuery } from '$lib/catalog/providers';
import { candidates, rankedCandidates, type Candidate, type ReleaseSeries } from '$lib/torrent/releases/candidates';
import { buildEpisodes } from '$lib/torrent/releases/episodes';
import { inspectPacks, type InspectPack } from '$lib/torrent/releases/packs';
import { FULL_FEED } from '$lib/torrent/releases/validation';
import { seasonTitle, seriesKey } from '$lib/torrent/releases/titles';
import type { SearchRelease } from '$lib/torrent/types';
import type { EpisodeRelease } from '$lib/catalog/types';

export type { ReleaseSeries };

export function hasReleaseEpisodes(series: ReleaseSeries, releases: readonly SearchRelease[]): boolean {
  return candidates(series, releases).length > 0;
}

export function releaseEpisodes(series: ReleaseSeries, releases: readonly SearchRelease[]): EpisodeRelease[] {
  return buildEpisodes(series, rankedCandidates(series, releases));
}

function packQueries(title: string): string[] {
  const { base, season } = seasonTitle(title);
  return [title + ' batch', base + ' S' + String(season ?? 1).padStart(2, '0'), title + ' complete'];
}

export function additionalPackSearch(query: string, results: ReleaseSeries[], releases: SearchRelease[]) {
  if (releases.length < FULL_FEED) return;
  const key = seriesKey(query);
  const series = results.find((result) => result.status === 'FINISHED' && result.format !== 'MOVIE'
    && [result.title, ...(result.aliases ?? [])].some((title) => seriesKey(title) === key));
  if (!series || hasReleaseEpisodes(series, releases)) return;
  return { series, queries: packQueries(query).filter((term) => term !== query && validSearchQuery(term)) };
}

type LoadReleases = (query: string) => Promise<SearchRelease[]>;

class ReleaseSearch {
  private readonly load: LoadReleases;
  private readonly series: ReleaseSeries;
  private readonly checked = new Set<string>();
  private readonly releases = new Map<string, SearchRelease>();
  private checkedPacks = false;
  matches: Candidate[] = [];

  constructor(load: LoadReleases, series: ReleaseSeries) {
    this.load = load;
    this.series = series;
  }

  private async search(title: string): Promise<number> {
    const key = title.trim().toLowerCase();
    if (this.checked.has(key) || !validSearchQuery(title)) return 0;
    this.checked.add(key);
    const found = await this.load(title);
    for (const release of found) this.releases.set(release.infoHash + release.title, release);
    this.matches = rankedCandidates(this.series, [...this.releases.values()]);
    return found.length;
  }

  private needsMore(): boolean {
    if (!this.matches.length) return true;
    if (this.series.status !== 'FINISHED' || !this.series.episodes) return false;
    const available = new Set(this.matches.flatMap((match) => match.numbers));
    return available.size < this.series.episodes && !this.matches.some((match) => match.batch && !match.numbers.length);
  }

  private async searchPacks(title: string) {
    this.checkedPacks = true;
    for (const query of packQueries(title)) {
      await this.search(query);
      if (!this.needsMore()) break;
    }
  }

  async find(alternatives: (string | undefined)[], onPartialFailure: (reason: unknown) => void) {
    const { title, status } = this.series;
    try {
      for (const term of [title, ...alternatives, seasonTitle(title).base]) {
        if (!term) continue;
        const full = await this.search(term) >= FULL_FEED;
        if (full && !this.checkedPacks && status === 'FINISHED' && this.needsMore()) await this.searchPacks(term);
        if (this.matches.length) break;
      }
    } catch (reason) {
      if (!this.matches.length) throw reason;
      onPartialFailure(reason);
    }
  }
}

export async function findReleaseEpisodes(
  load: LoadReleases,
  series: ReleaseSeries,
  alternatives: (string | undefined)[],
  onPartialFailure: (reason: unknown) => void,
  inspect?: InspectPack
): Promise<EpisodeRelease[]> {
  const search = new ReleaseSearch(load, series);
  await search.find(alternatives, onPartialFailure);
  if (inspect) await inspectPacks(search.matches, series, inspect, onPartialFailure);
  return buildEpisodes(series, search.matches);
}
