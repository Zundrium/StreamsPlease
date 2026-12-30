import { validTorrentId } from '$lib/torrent/releases/validation';
import { MAX_BATCH, releaseTitle } from '$lib/torrent/releases/titles';
import type { Candidate, ReleaseSeries } from '$lib/torrent/releases/candidates';

export type InspectPack = (torrentId: string, infoHash: string) => Promise<number[]>;

const MAX_PACK_LOOKUPS = 3;

function missingEpisodes(numbers: number[], covered: Set<number>, total?: number): boolean {
  if (numbers.length) return numbers.some((number) => !covered.has(number));
  return !covered.size || Boolean(total && covered.size < total);
}

function verifiedNumbers(match: Candidate, actual: number[], total?: number): number[] {
  const range = releaseTitle(match.release)?.range;
  return actual.filter((n) => (!total || n <= total)
    && (!range || (n >= range.first && n <= range.last))).slice(0, MAX_BATCH);
}

class PackLookup {
  private remaining = MAX_PACK_LOOKUPS;
  private readonly covered = new Set<number>();

  async check(match: Candidate, inspect: InspectPack, total?: number): Promise<void> {
    const { torrentId, infoHash } = match.release;
    if (match.batch && validTorrentId(torrentId) && missingEpisodes(match.numbers, this.covered, total)) {
      if (this.remaining > 0) {
        this.remaining--;
        match.numbers = verifiedNumbers(match, await inspect(torrentId, infoHash), total);
      } else if (match.inferred) {
        match.numbers = match.numbers.filter((n) => this.covered.has(n));
      }
    }
    for (const n of match.numbers) this.covered.add(n);
  }
}

export async function inspectPacks(
  matches: Candidate[],
  series: ReleaseSeries,
  inspect: InspectPack,
  report: (reason: unknown) => void
): Promise<void> {
  const lookup = new PackLookup();
  try {
    for (const match of matches) await lookup.check(match, inspect, series.episodes);
  } catch (reason) {
    report(reason);
  }
}
