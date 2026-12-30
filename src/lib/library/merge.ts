import type { EpisodeResumePoint, LibraryEntry } from '$lib/library/types';
import { MAX_LIBRARY_ENTRIES } from '$lib/library/limits';
import type { LibraryIdentity } from '$lib/library/identity';
import { unique, sortEpisodeNumbers } from '$lib/library/episode-order';
import { activeResumePoint } from '$lib/library/resume';
import { normalizeLibraryEntry } from '$lib/library/validation';

function latestResumePoint(
  left: EpisodeResumePoint | undefined,
  right: EpisodeResumePoint | undefined
): EpisodeResumePoint | undefined {
  if (!left || !right) return left ?? right;
  return Date.parse(right.updatedAt) > Date.parse(left.updatedAt) ? right : left;
}

function mergeLibraryEntry(current: LibraryEntry, imported: LibraryEntry): LibraryEntry {
  const newer = Date.parse(imported.updatedAt) >= Date.parse(current.updatedAt) ? imported : current;
  const older = newer === imported ? current : imported;
  const watchedEpisodes = sortEpisodeNumbers(unique([...current.watchedEpisodes, ...imported.watchedEpisodes]));
  return {
    ...older, ...newer, watchedEpisodes,
    anilistId: newer.anilistId ?? older.anilistId,
    malId: newer.malId ?? older.malId,
    metadataId: newer.metadataId ?? older.metadataId,
    finishedAt: newer.finishedAt ?? (newer.status === older.status ? older.finishedAt : undefined),
    resumePoint: activeResumePoint(latestResumePoint(current.resumePoint, imported.resumePoint), watchedEpisodes),
    addedAt: Date.parse(current.addedAt) <= Date.parse(imported.addedAt) ? current.addedAt : imported.addedAt
  };
}

function mergeDuplicates(entries: LibraryEntry[], entry: LibraryEntry, [first, ...others]: number[]) {
  const identity = entries[first];
  let merged = mergeLibraryEntry(identity, entry);
  for (const index of others) merged = mergeLibraryEntry(merged, entries[index]);
  entries[first] = {
    ...merged,
    slug: identity.slug,
    anilistId: identity.anilistId ?? merged.anilistId,
    malId: identity.anilistId && merged.anilistId !== identity.anilistId ? identity.malId : merged.malId,
    metadataId: identity.metadataId ?? merged.metadataId
  };
  for (const index of others.reverse()) entries.splice(index, 1);
}

export function normalizeLibraryEntries(values: unknown[]): LibraryEntry[] {
  const now = new Date().toISOString();
  const entries: LibraryEntry[] = [];
  for (const value of values) {
    const entry = normalizeLibraryEntry(value, now);
    if (!entry) continue;
    const matches = entries.flatMap((existing, index) =>
      existing.slug === entry.slug || (entry.anilistId !== undefined && existing.anilistId === entry.anilistId)
        ? [index] : []);
    if (matches.length) mergeDuplicates(entries, entry, matches);
    else entries.push(entry);
  }
  return entries;
}

export class LibraryIndex {
  private readonly ids = new Map<number, number>();
  private readonly slugs = new Map<string, number>();

  constructor(entries: LibraryIdentity[], error: string) {
    for (const [index, entry] of entries.entries()) {
      if ((entry.anilistId && this.ids.has(entry.anilistId)) || this.slugs.has(entry.slug)) throw new Error(error);
      this.record(entry, index);
    }
  }

  private record(entry: LibraryIdentity, index: number) {
    if (entry.anilistId) this.ids.set(entry.anilistId, index);
    this.slugs.set(entry.slug, index);
  }

  private match(entries: LibraryEntry[], entry: LibraryEntry) {
    const id = entry.anilistId ? this.ids.get(entry.anilistId) : undefined;
    const slug = this.slugs.get(entry.slug);
    const index = id ?? slug;
    if (index === undefined) return;
    const previousId = entries[index].anilistId;
    if ((slug !== undefined && slug !== index) || (previousId && entry.anilistId && previousId !== entry.anilistId)) {
      throw new Error(`The imported identity for ${entry.title} conflicts with this library.`);
    }
    return index;
  }

  merge(entries: LibraryEntry[], entry: LibraryEntry) {
    const index = this.match(entries, entry);
    if (index === undefined) {
      if (entries.length >= MAX_LIBRARY_ENTRIES) throw new Error('The imported library would contain too many entries.');
      this.record(entry, entries.length);
      entries.push(entry);
      return;
    }
    const previous = entries[index];
    const next = mergeLibraryEntry(previous, entry);
    if (previous.slug !== next.slug && this.slugs.get(previous.slug) === index) this.slugs.delete(previous.slug);
    entries[index] = next;
    this.record(next, index);
  }
}

export function mergeLibraryEntries(current: LibraryEntry[], imported: LibraryEntry[]): LibraryEntry[] {
  if (current.length > MAX_LIBRARY_ENTRIES) throw new Error('The current library contains too many entries.');
  const merged = [...current];
  const index = new LibraryIndex(merged, 'The current library contains conflicting show identities.');
  for (const entry of imported) index.merge(merged, entry);
  return merged;
}
