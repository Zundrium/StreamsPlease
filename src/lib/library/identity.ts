import type { ScheduleShow, ShowDetails } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';

type LibraryMatch = {
  index: number;
  entry: LibraryEntry | undefined;
  conflict: boolean;
};

const conflictingSeries: LibraryMatch = Object.freeze({ index: -1, entry: undefined, conflict: true });

export function matchLibrarySeries(
  entries: readonly LibraryEntry[], anilistId?: number, slug?: string
): LibraryMatch {
  if (anilistId) {
    const index = entries.findIndex(entry => entry.anilistId === anilistId);
    if (index >= 0) return { index, entry: entries[index], conflict: false };
  }
  const index = slug ? entries.findIndex(entry => entry.slug === slug) : -1;
  const entry = entries[index];
  if (anilistId && entry?.anilistId && entry.anilistId !== anilistId) return conflictingSeries;
  return { index, entry, conflict: false };
}

export function libraryEntryMatches(entry: LibraryEntry, anilistId?: number, slug?: string): boolean {
  if (entry.anilistId && anilistId) return entry.anilistId === anilistId;
  return entry.slug === slug;
}

export interface LibraryIdentity {
  anilistId?: number;
  slug: string;
}

export function showIdentity(
  details: ShowDetails,
  show: ScheduleShow
): LibraryIdentity {
  return {
    anilistId: details.metadata_id ?? show.anilist_id,
    slug: details.slug || show.page
  };
}

export function matchLibraryShow(
  entries: readonly LibraryEntry[], details: ShowDetails, show: ScheduleShow
): LibraryMatch {
  const { anilistId, slug } = showIdentity(details, show);
  if (show.anilist_id && anilistId !== show.anilist_id) return conflictingSeries;
  return matchLibrarySeries(entries, anilistId, slug);
}

export function keepIdentity(entries: LibraryEntry[], index: number, next: LibraryEntry): LibraryEntry {
  const previous = entries[index];
  const slugTaken = entries.some((entry, other) => other !== index && entry.slug === next.slug);
  const idTaken = next.anilistId !== undefined &&
    entries.some((entry, other) => other !== index && entry.anilistId === next.anilistId);
  return {
    ...next,
    slug: slugTaken ? previous.slug : next.slug,
    anilistId: previous.anilistId ?? (idTaken ? undefined : next.anilistId),
    metadataId: previous.metadataId ?? (idTaken ? undefined : next.metadataId)
  };
}

export function replaceAt(entries: LibraryEntry[], index: number, next: LibraryEntry): LibraryEntry[] {
  const result = [...entries];
  result[index] = next;
  return result;
}
