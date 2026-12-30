import { entryFromShow } from '$lib/library/metadata';
import { matchLibrarySeries } from '$lib/library/identity';
import {
  DAY_ORDER,
  type DayName,
  type ScheduleResponse,
  type ScheduleShow,
  type ShowDetails
} from '$lib/catalog/types';
import type { LibraryBackupEntry, LibraryEntry } from '$lib/library/types';

export interface LibraryHydrationDeps {
  timezone: string;
  loadSchedule(timezone: string): Promise<ScheduleResponse>;
  loadShow(
    slug: string,
    timezone: string,
    anilistId?: number
  ): Promise<ShowDetails>;
  existing?: readonly LibraryEntry[];
  concurrency?: number;
}

type ScheduledShows = Map<string, { day: DayName; show: ScheduleShow }>;

async function loadScheduledShows(deps: LibraryHydrationDeps): Promise<ScheduledShows> {
  const scheduled: ScheduledShows = new Map();
  try {
    const schedule = await deps.loadSchedule(deps.timezone);
    for (const day of DAY_ORDER) {
      for (const show of schedule.schedule[day] ?? []) scheduled.set(show.page, { day, show });
    }
  } catch {
    scheduled.clear();
  }
  return scheduled;
}

function restoredProgress(backup: LibraryBackupEntry) {
  const { following, libraryDismissed, discoveryVerdict, checkedAt, watchedEpisodes, resumePoint, addedAt, updatedAt } = backup;
  return {
    following, libraryDismissed, discoveryVerdict, checkedAt,
    watchedEpisodes: [...watchedEpisodes], resumePoint, addedAt, updatedAt
  };
}

function fallbackEntry(backup: LibraryBackupEntry, existing: readonly LibraryEntry[]): LibraryEntry {
  const { anilistId, slug } = backup;
  const local = matchLibrarySeries(existing, anilistId, slug).entry;
  const metadata = local ?? {
    anilistId, slug, title: slug, imageUrl: '', metadataId: anilistId, availableEpisodes: []
  };
  return { ...metadata, ...restoredProgress(backup) };
}

function fallbackShow(backup: LibraryBackupEntry, details: ShowDetails) {
  return {
    title: details.title,
    page: details.slug || backup.slug,
    image_url: details.image_url,
    time: '',
    anilist_id: details.metadata_id ?? backup.anilistId
  };
}

async function hydrateBackup(
  backup: LibraryBackupEntry, deps: LibraryHydrationDeps, scheduledShows: ScheduledShows
): Promise<LibraryEntry> {
  const details = await deps.loadShow(backup.slug, deps.timezone, backup.anilistId);
  const mismatched = backup.anilistId && details.metadata_id && backup.anilistId !== details.metadata_id;
  if (mismatched) throw new Error('The provider returned a different series for this backup.');
  const scheduled = scheduledShows.get(backup.slug);
  const show = scheduled?.show ?? fallbackShow(backup, details);
  return {
    ...entryFromShow(details, show, scheduled?.day),
    anilistId: details.metadata_id ?? backup.anilistId,
    ...restoredProgress(backup)
  };
}

type HydratedLibrary = { entries: LibraryEntry[]; failed: string[] };

async function hydrateBatch(
  batch: LibraryBackupEntry[], deps: LibraryHydrationDeps, schedule: ScheduledShows, result: HydratedLibrary
) {
  const settled = await Promise.allSettled(batch.map(backup => hydrateBackup(backup, deps, schedule)));
  settled.forEach((entry, position) => {
    if (entry.status === 'fulfilled') result.entries.push(entry.value);
    else {
      result.failed.push(batch[position].slug);
      result.entries.push(fallbackEntry(batch[position], deps.existing ?? []));
    }
  });
}

export async function hydrateLibraryBackups(
  backups: LibraryBackupEntry[], deps: LibraryHydrationDeps
): Promise<HydratedLibrary> {
  const result: HydratedLibrary = { entries: [], failed: [] };
  if (!backups.length) return result;
  const schedule = await loadScheduledShows(deps);
  const size = Math.max(1, Math.floor(deps.concurrency ?? 4));
  for (let index = 0; index < backups.length; index += size) {
    await hydrateBatch(backups.slice(index, index + size), deps, schedule, result);
  }
  return result;
}
