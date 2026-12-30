import { decodeEntities, posterUrl, preferredTitle, seasonLabel } from '$lib/catalog/presentation';
import type { SeasonCatalogMatch } from '$lib/catalog/season.svelte';
import type {
  AnimeSeason,
  AniListSeasonShow,
  CatalogMedia,
  DayName,
  ArchiveShow,
  ScheduleShow
} from '$lib/catalog/types';

export type DiscoveryMode = 'airing' | 'recommendations';

export interface DiscoveryCandidate {
  mode: DiscoveryMode;
  anime: CatalogMedia;
  show: ScheduleShow;
  season?: AnimeSeason;
  year?: number;
  day?: DayName;
}

export function candidateKey(candidate: DiscoveryCandidate | null | undefined): string {
  return candidate
    ? `${candidate.mode}:${candidate.anime.id}:${candidate.show.page}`
    : '';
}

export function hasSeriesPrequel(show: AniListSeasonShow): boolean {
  return (show.relations?.edges ?? []).some(
    (edge) =>
      ['PREQUEL', 'PARENT'].includes(edge.relationType ?? '') &&
      edge.node?.type === 'ANIME' &&
      ['TV', 'TV_SHORT', 'ONA'].includes(edge.node.format ?? '')
  );
}

const NUMBERED_MARKERS = [
  /\bs\s*(\d+)\b/g,
  /\bseason\s*(\d+)\b/g,
  /\bpart\s*(\d+)\b/g,
  /\bcour\s*(\d+)\b/g,
  /\b(\d+)(?:nd|rd|th)\s+(?:season|part|cour)\b/g
];
const SPELLED_MARKER = /\b(?:second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:season|part|cour)\b/;

export function isObviousSequelTitle(value: string): boolean {
  const title = decodeEntities(value).toLowerCase();
  return NUMBERED_MARKERS.some((pattern) =>
    [...title.matchAll(pattern)].some((match) => Number(match[1]) >= 2)
  ) || SPELLED_MARKER.test(title);
}

function releaseDate(year: number, month: number, day: number): string {
  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(new Date(year, month - 1, day));
}

export function candidateTiming(candidate: DiscoveryCandidate): string {
  if (candidate.day && candidate.show.time) {
    return `${candidate.day} · ${candidate.show.time}`;
  }
  const { year, month, day } = candidate.anime.startDate ?? {};
  if (year && month && day) return releaseDate(year, month, day);
  if (candidate.season && candidate.year) {
    return `${seasonLabel(candidate.season)} ${candidate.year}`;
  }
  return 'Release date unavailable';
}

function airingShow({ anime, provider, schedule }: SeasonCatalogMatch): ScheduleShow {
  return {
    title: preferredTitle(anime),
    page: provider.page,
    image_url: posterUrl(anime.coverImage?.extraLarge ?? anime.coverImage?.large ?? schedule?.image_url ?? ''),
    time: schedule?.time ?? '',
    anilist_id: anime.id,
    provider: provider.provider
  };
}

export function toAiringCandidate(
  match: SeasonCatalogMatch,
  season: AnimeSeason,
  year: number
): DiscoveryCandidate | undefined {
  const anime = match.anime;
  if (hasSeriesPrequel(anime) || isObviousSequelTitle(preferredTitle(anime))) return undefined;
  return { mode: 'airing', anime, show: airingShow(match), season, year, day: match.day };
}

interface RecommendationSource {
  anime: CatalogMedia;
  provider: ArchiveShow;
}

export function toRecommendationCandidate({ anime, provider }: RecommendationSource): DiscoveryCandidate {
  return {
    mode: 'recommendations',
    anime,
    show: {
      ...provider,
      title: preferredTitle(anime),
      image_url: anime.coverImage?.extraLarge ?? anime.coverImage?.large ?? '',
      time: '',
      anilist_id: anime.id
    },
    season: anime.season,
    year: anime.seasonYear
  };
}
