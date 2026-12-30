import type { LibraryBackupEntry, LibraryEntry } from '$lib/library/types';
import { isRecord } from '$lib/shared/guards';
import { MAX_LIBRARY_ENTRIES, MAX_LIBRARY_FILE_BYTES } from '$lib/library/limits';
import { unique, sortEpisodeNumbers } from '$lib/library/episode-order';
import { isLibraryBackupEntry } from '$lib/library/validation';
import { LibraryIndex } from '$lib/library/merge';

const EXPORT_FORMAT = 'streamsplease-library';
const EXPORT_VERSION = 1;

function backupEntry(entry: LibraryEntry): LibraryBackupEntry {
  const { anilistId, slug, following, libraryDismissed, discoveryVerdict, checkedAt } = entry;
  const { watchedEpisodes, resumePoint, addedAt, updatedAt } = entry;
  return {
    anilistId, slug, following, libraryDismissed, discoveryVerdict, checkedAt,
    watchedEpisodes: sortEpisodeNumbers(unique(watchedEpisodes)), resumePoint, addedAt, updatedAt
  };
}

export function createLibraryExport(entries: LibraryEntry[]): string {
  if (entries.length > MAX_LIBRARY_ENTRIES) throw new Error('The current library contains too many entries.');
  const backups = entries.map(backupEntry);
  if (!backups.every(isLibraryBackupEntry)) {
    throw new Error('The current library contains data that cannot be exported.');
  }
  return JSON.stringify({
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    entries: backups
  }, null, 2);
}

function readExport(source: string): unknown {
  if (new TextEncoder().encode(source).byteLength > MAX_LIBRARY_FILE_BYTES) {
    throw new Error('The selected library file is too large.');
  }
  try {
    return JSON.parse(source);
  } catch {
    throw new Error('The selected file is not valid JSON.');
  }
}

export function parseLibraryExport(source: string): LibraryBackupEntry[] {
  const parsed = readExport(source);
  if (!isRecord(parsed) || parsed.format !== EXPORT_FORMAT) throw new Error('Choose a StreamsPlease library JSON file.');
  if (parsed.version !== EXPORT_VERSION) throw new Error('This library export version is not supported.');
  if (!Array.isArray(parsed.entries)) throw new Error('The library file does not contain an entries list.');
  if (parsed.entries.length > MAX_LIBRARY_ENTRIES) throw new Error('The library file contains too many entries.');
  if (!parsed.entries.every(isLibraryBackupEntry)) throw new Error('The library file contains an invalid entry.');
  new LibraryIndex(parsed.entries, 'The library file contains duplicate shows.');
  return parsed.entries;
}
