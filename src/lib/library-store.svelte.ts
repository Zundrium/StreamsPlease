import {
  applyDiscoveryVerdict,
  findLibraryEntryIndex,
  followSharedSeries,
  librarySection,
  markSeriesWatched,
  readLibraryState,
  mergeLibraryEntries,
  saveLibrary,
  setEpisodeProgress,
  setEpisodeWatched,
  setResumePoint,
  syncLibrarySeason,
  syncLibraryShow,
  toggleEpisodeWatched,
  toggleLibraryShow,
  type LibraryIdentity
} from '$lib/library';
import { hydrateLibraryBackups, type LibraryHydrationDeps } from '$lib/library-import';
import type {
  AniListSeasonShow,
  DayName,
  DiscoveryVerdict,
  LibraryBackupEntry,
  LibraryEntry,
  SubsPleaseScheduleShow,
  SubsPleaseShowResponse
} from '$lib/types';

export type LibraryPersistence = {
  load: () => LibraryEntry[];
  save: (entries: LibraryEntry[]) => boolean;
};

export type LibraryImportDeps = Omit<LibraryHydrationDeps, 'existing'>;

export class LibraryStore {
  entries = $state<LibraryEntry[]>([]);
  valid = true;
  stored = true;
  private readonly save: LibraryPersistence['save'];

  constructor(persistence?: LibraryPersistence) {
    if (persistence) {
      this.save = (entries) => persistence.save(entries);
      this.entries = persistence.load();
      return;
    }
    this.save = saveLibrary;
    const state = readLibraryState();
    this.entries = state.entries;
    this.valid = state.valid;
    this.stored = state.stored;
  }

  applyProfile(entries: LibraryEntry[]): void {
    this.persist(entries, 'Cannot save the synced library on this device.');
  }

  private persist(entries: LibraryEntry[], failure: string): void {
    if (!this.save(entries)) throw new Error(failure);
    this.valid = true;
    this.stored = true;
    this.entries = entries;
  }

  syncShow = (details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day?: DayName): void => {
    this.commit(syncLibraryShow(this.entries, details, show, day));
  };

  syncSeason = (shows: AniListSeasonShow[]): void => {
    this.commit(syncLibrarySeason(this.entries, shows));
  };

  followShared = (
    series: Parameters<typeof followSharedSeries>[1],
    details?: SubsPleaseShowResponse
  ): boolean => {
    const followed = followSharedSeries(this.entries, series, details);
    const added = followed !== this.entries;
    this.commit(followed);
    return added;
  };

  toggleShow = (details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day?: DayName): void => {
    this.commit(toggleLibraryShow(this.entries, details, show, day));
  };

  setVerdict = (
    details: SubsPleaseShowResponse,
    show: SubsPleaseScheduleShow,
    day: DayName | undefined,
    verdict?: DiscoveryVerdict
  ): void => {
    this.commit(applyDiscoveryVerdict(this.entries, details, show, day, verdict));
  };

  setEpisodeWatched = (identity: LibraryIdentity, episode: string, watched: boolean): LibraryEntry | undefined => {
    return this.commitProgress(identity, setEpisodeWatched(this.entries, identity, episode, watched));
  };

  toggleEpisodeWatched = (slug: string, episode: string): LibraryEntry | undefined => {
    return this.commitProgress({ slug }, toggleEpisodeWatched(this.entries, { slug }, episode));
  };

  setEpisodeProgress = (slug: string, progressCount: number): LibraryEntry | undefined => {
    return this.commitProgress({ slug }, setEpisodeProgress(this.entries, { slug }, progressCount));
  };

  markSeriesWatched = (
    details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow, day?: DayName
  ): LibraryEntry | undefined => {
    const next = markSeriesWatched(this.entries, details, show, day);
    if (next === this.entries) return;
    this.persist(next, 'Could not save your progress. Check the available storage and try again.');
    return next[findLibraryEntryIndex(next, details.metadata_id ?? show.anilist_id, details.slug || show.page)];
  };

  setResumePoint = (
    identity: LibraryIdentity,
    episode: string,
    position: number,
    duration: number
  ): void => {
    this.commit(setResumePoint(this.entries, identity, episode, position, duration));
  };

  importBackups = async (
    backups: LibraryBackupEntry[],
    deps: LibraryImportDeps
  ): Promise<{ failed: string[] }> => {
    const { entries, failed } = await hydrateLibraryBackups(backups, { ...deps, existing: this.entries });
    if (entries.length) this.commit(mergeLibraryEntries(this.entries, entries));
    return { failed };
  };

  private commitProgress(identity: LibraryIdentity, entries: LibraryEntry[]): LibraryEntry | undefined {
    if (entries === this.entries) return;
    const index = findLibraryEntryIndex(this.entries, identity.anilistId, identity.slug);
    const previous = this.entries[index];
    this.commit(entries);
    if (previous && librarySection(previous) !== 'completed' && librarySection(entries[index]) === 'completed') {
      return entries[index];
    }
  }

  private commit(entries: LibraryEntry[]): void {
    if (entries === this.entries) return;
    this.valid = this.save(entries);
    if (this.valid) this.stored = true;
    else console.error('The library could not be saved to local storage.');
    this.entries = entries;
  }
}
