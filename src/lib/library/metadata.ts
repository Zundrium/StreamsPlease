import { airingDateTimestamp, airingTimestamp } from '$lib/catalog/airing';
import { posterUrl } from '$lib/catalog/presentation';
import type {
  AniListDate,
  AniListSeasonShow,
  DayName,
  ScheduleShow,
  ShowDetails
} from '$lib/catalog/types';
import type { DiscoveryVerdict, LibraryEntry } from '$lib/library/types';
import { deepEqual } from '$lib/shared/equality';
import { unique, sortEpisodeNumbers } from '$lib/library/episode-order';
import { episodeNumberKey } from '$lib/catalog/episode-metadata';
import { isSeriesComplete } from '$lib/library/selectors';
import { optionalString, optionalScore, optionalId, myAnimeListId } from '$lib/library/validation';

type AiringMetadata = {
  status?: string;
  episodes?: number;
  endDate?: AniListDate;
  nextAiringEpisode?: { airingAt: number };
};

function finishDate(metadata: AiringMetadata, previous: LibraryEntry | undefined, now: string) {
  const justEnded = previous?.status === 'RELEASING' && !isSeriesComplete(previous);
  return airingDateTimestamp(metadata.endDate) ?? previous?.finishedAt ??
    (justEnded ? airingTimestamp(Math.floor(Date.parse(now) / 1000)) : undefined);
}

function airingFields(
  previous: LibraryEntry | undefined, availableEpisodes: string[], metadata: AiringMetadata, now: string
) {
  const status = optionalString(metadata.status) ?? previous?.status;
  const episodeCount = optionalId(metadata.episodes) ?? previous?.episodeCount;
  const complete = isSeriesComplete({ status, episodeCount, availableEpisodes });
  const finishedAt = complete && (status === 'FINISHED' || status === 'RELEASING')
    ? finishDate(metadata, previous, now) : undefined;
  const nextAiringAt = !complete && status === 'RELEASING'
    ? airingTimestamp(metadata.nextAiringEpisode?.airingAt) ?? previous?.nextAiringAt : undefined;
  return { status, episodeCount, finishedAt, nextAiringAt };
}

function refreshSeason(entry: LibraryEntry, show: AniListSeasonShow | undefined, now: string) {
  if (!show?.status) return entry;
  if (entry.status === 'FINISHED' && show.status !== 'FINISHED') return entry;
  if (entry.status === 'RELEASING' && show.status === 'NOT_YET_RELEASED') return entry;
  const next = {
    ...entry,
    malId: myAnimeListId(show.idMal) ?? entry.malId,
    ...airingFields(entry, entry.availableEpisodes, show, now)
  };
  return deepEqual(entry, next) ? entry : next;
}

export function syncLibrarySeason(
  entries: LibraryEntry[], shows: readonly AniListSeasonShow[], now = new Date().toISOString()
): LibraryEntry[] {
  const byId = new Map(shows.map(show => [show.id, show]));
  const result = entries.map(entry => entry.anilistId ? refreshSeason(entry, byId.get(entry.anilistId), now) : entry);
  return result.every((entry, index) => entry === entries[index]) ? entries : result;
}

function seriesIdentity(details: ShowDetails, show: ScheduleShow, previous?: LibraryEntry) {
  const anilistId = details.metadata_id ?? show.anilist_id ?? previous?.anilistId;
  return {
    anilistId,
    malId: myAnimeListId(details.mal_id) ?? (previous?.anilistId === anilistId ? previous?.malId : undefined),
    slug: details.slug || show.page,
    metadataId: details.metadata_id ?? show.anilist_id ?? previous?.metadataId
  };
}

function seriesArtwork(details: ShowDetails, show: ScheduleShow, previous?: LibraryEntry) {
  const saved = details.metadata_id ? undefined : previous;
  const imageUrl = details.image_url || show.image_url;
  return {
    title: saved ? saved.title : details.title || show.title,
    imageUrl: saved && (posterUrl(saved.imageUrl) || !posterUrl(imageUrl)) ? saved.imageUrl : imageUrl,
    bannerImageUrl: details.banner_image_url ?? previous?.bannerImageUrl,
    synopsis: saved ? saved.synopsis ?? details.synopsis : details.synopsis || previous?.synopsis,
    genres: details.genres ?? previous?.genres,
    year: details.year ?? previous?.year,
    averageScore: optionalScore(details.average_score) ?? previous?.averageScore,
    trailer: details.trailer ?? previous?.trailer
  };
}

function episodeSchedule(details: ShowDetails, previous: LibraryEntry | undefined, now: string) {
  const labels = Object.values(details.episode ?? {}).map(release => release.episode);
  const fallback = details.providerWarnings?.length || !labels.length ? previous?.availableEpisodes ?? [] : [];
  const availableEpisodes = sortEpisodeNumbers(unique([...fallback, ...labels]));
  const airing = airingFields(previous, availableEpisodes, {
    status: details.status,
    episodes: details.episode_count,
    endDate: details.end_date,
    nextAiringEpisode: details.next_airing_episode
  }, now);
  return { ...airing, availableEpisodes };
}

function savedChoices(previous: LibraryEntry | undefined, now: string) {
  return {
    following: previous?.following ?? true,
    libraryDismissed: previous?.libraryDismissed,
    discoveryVerdict: previous?.discoveryVerdict,
    checkedAt: previous?.checkedAt,
    addedAt: previous?.addedAt ?? now,
    updatedAt: now
  };
}

function savedProgress(previous: LibraryEntry | undefined, availableEpisodes: string[]) {
  const known = new Set(availableEpisodes);
  const labels = new Map(availableEpisodes.map(label => [episodeNumberKey(label), label]));
  const current = (label: string) => known.has(label) ? label : labels.get(episodeNumberKey(label)) ?? label;
  const point = previous?.resumePoint;
  return {
    watchedEpisodes: unique((previous?.watchedEpisodes ?? []).map(current)),
    resumePoint: point && { ...point, episode: current(point.episode) }
  };
}

export function entryFromShow(
  details: ShowDetails, show: ScheduleShow, day?: DayName,
  previous?: LibraryEntry, now = new Date().toISOString()
): LibraryEntry {
  const schedule = episodeSchedule(details, previous, now);
  return {
    ...seriesIdentity(details, show, previous),
    ...seriesArtwork(details, show, previous),
    ...savedChoices(previous, now),
    day: day ?? previous?.day,
    airingTime: show.time || previous?.airingTime,
    ...schedule,
    ...savedProgress(previous, schedule.availableEpisodes)
  };
}

export function entryFromDiscovery(
  details: ShowDetails, show: ScheduleShow, verdict: DiscoveryVerdict,
  day?: DayName, previous?: LibraryEntry, now = new Date().toISOString()
): LibraryEntry {
  return {
    ...entryFromShow(details, show, day, previous, now),
    following: verdict === 'love' || previous?.following === true,
    libraryDismissed: verdict === 'love' ? false : previous?.libraryDismissed,
    discoveryVerdict: verdict,
    checkedAt: now
  };
}
