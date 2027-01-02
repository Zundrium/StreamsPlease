import {
  applyDiscoveryVerdict,
  followSharedSeries,
  syncLibraryShow,
  toggleLibraryShow
} from '$lib/library/membership';
import { matchLibrarySeries, matchLibraryShow, type LibraryIdentity } from '$lib/library/identity';
import { librarySection } from '$lib/library/selectors';
import {
  finishEpisode,
  markSeriesWatched,
  setEpisodeProgress,
  setEpisodeWatched,
  toggleEpisodeWatched
} from '$lib/library/watched';
import { readLibraryState, saveLibrary, type LibraryState } from '$lib/library/local-storage';
import { mergeLibraryEntries } from '$lib/library/merge';
import { MAIN_PROFILE } from '$lib/library/profile-types';
import { setResumePoint } from '$lib/library/resume';
import { syncLibrarySeason } from '$lib/library/metadata';
import { hydrateLibraryBackups, type LibraryHydrationDeps } from '$lib/library/hydrate-backup';
import type {
  AniListSeasonShow,
  DayName,
  ScheduleShow,
  ShowDetails
} from '$lib/catalog/types';
import type { DiscoveryVerdict, LibraryBackupEntry, LibraryEntry } from '$lib/library/types';

export type LibraryPersistence = {
  load: () => LibraryEntry[];
  save: (entries: LibraryEntry[]) => boolean;
};

export type LibraryImportDeps = Omit<LibraryHydrationDeps, 'existing'>;

export class LibraryStore {
  entries = $state.raw<LibraryEntry[]>([]);
  valid = true;
  stored = true;
  profile = MAIN_PROFILE;
  private readonly save: LibraryPersistence['save'];

  constructor(persistence?: LibraryPersistence) {
    if (persistence) {
      this.save = (entries) => persistence.save(entries);
      this.entries = persistence.load();
      return;
    }
    this.save = (entries) => saveLibrary(entries, undefined, this.profile);
    this.open(MAIN_PROFILE, readLibraryState());
  }

  get state(): LibraryState {
    const { entries, valid, stored } = this;
    return { entries, valid, stored };
  }

  open(profile: string, { entries, valid, stored }: LibraryState): void {
    this.profile = profile;
    this.entries = entries;
    this.valid = valid;
    this.stored = stored;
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

  syncShow = (details: ShowDetails, show: ScheduleShow, day?: DayName): void => {
    this.commit(syncLibraryShow(this.entries, details, show, day));
  };

  syncSeason = (shows: AniListSeasonShow[]): void => {
    this.commit(syncLibrarySeason(this.entries, shows));
  };

  followShared = (
    series: Parameters<typeof followSharedSeries>[1],
    details?: ShowDetails
  ): boolean => {
    const followed = followSharedSeries(this.entries, series, details);
    const added = followed !== this.entries;
    this.commit(followed);
    return added;
  };

  toggleShow = (details: ShowDetails, show: ScheduleShow, day?: DayName): void => {
    this.commit(toggleLibraryShow(this.entries, details, show, day));
  };

  setVerdict = (
    details: ShowDetails,
    show: ScheduleShow,
    day: DayName | undefined,
    verdict?: DiscoveryVerdict
  ): void => {
    this.commit(applyDiscoveryVerdict(this.entries, details, show, day, verdict));
  };

  setEpisodeWatched = (identity: LibraryIdentity, episode: string, watched: boolean): LibraryEntry | undefined => {
    return this.commitProgress(identity, setEpisodeWatched(this.entries, identity, episode, watched));
  };

  finishEpisode = (identity: LibraryIdentity, episode: string): LibraryEntry | undefined => {
    return this.commitProgress(identity, finishEpisode(this.entries, identity, episode));
  };

  toggleEpisodeWatched = (slug: string, episode: string): LibraryEntry | undefined => {
    return this.commitProgress({ slug }, toggleEpisodeWatched(this.entries, { slug }, episode));
  };

  setEpisodeProgress = (slug: string, progressCount: number): LibraryEntry | undefined => {
    return this.commitProgress({ slug }, setEpisodeProgress(this.entries, { slug }, progressCount));
  };

  markSeriesWatched = (
    details: ShowDetails, show: ScheduleShow, day?: DayName
  ): LibraryEntry | undefined => {
    const next = markSeriesWatched(this.entries, details, show, day);
    if (next === this.entries) return;
    this.persist(next, 'Could not save your progress. Check the available storage and try again.');
    return matchLibraryShow(next, details, show).entry;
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
    const { profile } = this;
    const { entries, failed } = await hydrateLibraryBackups(backups, { ...deps, existing: this.entries });
    if (profile !== this.profile) throw new Error('The profile changed during the import. Import the file again.');
    if (entries.length) this.commit(mergeLibraryEntries(this.entries, entries));
    return { failed };
  };

  private commitProgress(identity: LibraryIdentity, entries: LibraryEntry[]): LibraryEntry | undefined {
    if (entries === this.entries) return;
    const { index } = matchLibrarySeries(this.entries, identity.anilistId, identity.slug);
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
