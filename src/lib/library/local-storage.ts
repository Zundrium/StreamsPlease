import type { LibraryEntry } from '$lib/library/types';
import { writeLocalData } from '$lib/shared/local-data';
import { normalizeLibraryEntries } from '$lib/library/merge';

const STORAGE_KEY = 'streamsplease.library.v2';

export function readLibraryState(storage?: Storage): { entries: LibraryEntry[]; valid: boolean; stored: boolean } {
  try {
    const source = (storage ?? window.localStorage).getItem(STORAGE_KEY);
    if (source === null) return { entries: [], valid: true, stored: false };
    const raw: unknown = JSON.parse(source);
    if (!Array.isArray(raw)) return { entries: [], valid: false, stored: true };
    const entries = normalizeLibraryEntries(raw);
    return { entries, valid: entries.length === raw.length, stored: true };
  } catch {
    return { entries: [], valid: false, stored: false };
  }
}

export function saveLibrary(entries: LibraryEntry[], storage?: Storage): boolean {
  try {
    writeLocalData(storage ?? window.localStorage, STORAGE_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}
