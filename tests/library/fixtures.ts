import { readLibraryState, saveLibrary } from '$lib/library/local-storage';
import type { LibraryEntry } from '$lib/library/types';
import type { EpisodeRelease, ScheduleShow, ShowDetails } from '$lib/catalog/types';
import { MemoryStorage } from '../support/memory-storage.ts';

export const T0 = '2025-01-01T00:00:00.000Z';
export const T1 = '2025-02-01T00:00:00.000Z';
export const T2 = '2025-03-01T00:00:00.000Z';

export function entry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    anilistId: 1,
    slug: 'show-a',
    title: 'Show A',
    imageUrl: '',
    following: true,
    availableEpisodes: ['01', '02', '03'],
    watchedEpisodes: [],
    addedAt: T0,
    updatedAt: T0,
    ...overrides
  };
}

export function details(slug: string, anilistId?: number, episodes = ['01', '02', '03']): ShowDetails {
  const releases = episodes.map<[string, EpisodeRelease]>(episode => [
    episode, { time: '', release_date: '', show: slug, episode, downloads: [] }
  ]);
  return {
    title: `Title ${slug}`, synopsis: 'Synopsis', image_url: 'img', slug,
    metadata_id: anilistId, episode: Object.fromEntries(releases), batch: {}
  };
}

export function scheduleShow(slug: string, anilistId?: number): ScheduleShow {
  return { title: `Title ${slug}`, page: slug, image_url: 'img', time: '12:00', anilist_id: anilistId };
}

export function roundTrip(entries: LibraryEntry[]) {
  const storage = new MemoryStorage();
  if (!saveLibrary(entries, storage)) throw new Error('Failed to store test entries');
  return readLibraryState(storage).entries;
}

export function readStored(values: unknown[]) {
  const storage = new MemoryStorage();
  storage.setItem('streamsplease.library.v2', JSON.stringify(values));
  return readLibraryState(storage).entries;
}
