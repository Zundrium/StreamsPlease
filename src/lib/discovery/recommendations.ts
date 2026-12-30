import { validCatalogId } from '$lib/catalog/guards';
import { CONFIRMED_MATCH_CONFIDENCE, matchArchiveSeason, type ProviderMappings } from '$lib/catalog/matching';
import { preferredTitle } from '$lib/catalog/presentation';
import type { CatalogMedia, ArchiveShow, ShowDetails } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';

export interface RecommendationMatch {
  anime: CatalogMedia;
  provider: ArchiveShow;
  confidence: number;
}

function entryTimestamp(entry: LibraryEntry): number {
  for (const value of [entry.checkedAt, entry.updatedAt, entry.addedAt]) {
    const timestamp = typeof value === 'string' ? Date.parse(value) : Number.NaN;
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return 0;
}

type Seed = LibraryEntry & { anilistId: number };

function isLoved(entry: LibraryEntry): entry is Seed {
  return entry.discoveryVerdict === 'love' && validCatalogId(entry.anilistId);
}

function byMostRecent(left: Seed, right: Seed): number {
  return entryTimestamp(right) - entryTimestamp(left)
    || left.anilistId - right.anilistId
    || left.slug.localeCompare(right.slug);
}

export function recommendationSeedIds(entries: LibraryEntry[], limit = 10): number[] {
  const maximum = Math.max(0, Math.min(10, Math.floor(limit)));
  const loved = entries.filter(isLoved).sort(byMostRecent);
  return [...new Set(loved.map((entry) => entry.anilistId))].slice(0, maximum);
}

export function matchAvailableRecommendations(
  recommendations: CatalogMedia[],
  providerShows: ArchiveShow[],
  mappings: ProviderMappings = {}
): RecommendationMatch[] {
  const matches = matchArchiveSeason(recommendations, providerShows, mappings);
  return recommendations.flatMap((anime): RecommendationMatch[] => {
    const match = matches.get(anime.id);
    return match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE
      ? [{ anime, provider: match.provider, confidence: match.confidence }]
      : [];
  });
}

export function filterReviewedRecommendations(
  recommendations: RecommendationMatch[],
  entries: LibraryEntry[]
): RecommendationMatch[] {
  const reviewed = entries.filter((entry) => Boolean(entry.discoveryVerdict));
  return recommendations.filter(
    ({ anime, provider }) =>
      !reviewed.some(
        (entry) =>
          (entry.anilistId !== undefined && entry.anilistId === anime.id) ||
          entry.slug === provider.page
      )
  );
}

function presentation(details: ShowDetails, recommendation: CatalogMedia) {
  return {
    title: preferredTitle(recommendation),
    synopsis: recommendation.description?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || details.synopsis,
    image_url: recommendation.coverImage?.extraLarge ?? recommendation.coverImage?.large ?? details.image_url,
    banner_image_url: recommendation.bannerImage ?? details.banner_image_url,
    trailer: recommendation.trailer ?? details.trailer,
    genres: recommendation.genres ?? details.genres,
    average_score: recommendation.averageScore ?? details.average_score,
    popularity: recommendation.popularity ?? details.popularity
  };
}

function broadcast(details: ShowDetails, recommendation: CatalogMedia) {
  return {
    year: recommendation.startDate?.year ?? recommendation.seasonYear ?? details.year,
    season: recommendation.season ?? details.season,
    start_date: recommendation.startDate ?? details.start_date,
    end_date: recommendation.endDate ?? details.end_date,
    format: recommendation.format ?? details.format,
    status: recommendation.status ?? details.status,
    episode_count: recommendation.episodes ?? details.episode_count,
    duration: recommendation.duration ?? details.duration,
    next_airing_episode: recommendation.nextAiringEpisode ?? details.next_airing_episode,
    relations: recommendation.relations ?? details.relations
  };
}

export function mergeRecommendationDetails(
  details: ShowDetails,
  recommendation: CatalogMedia,
  metadataSource?: string
): ShowDetails {
  return {
    ...details,
    ...presentation(details, recommendation),
    ...broadcast(details, recommendation),
    metadata_source: metadataSource ?? details.metadata_source,
    metadata_url: recommendation.siteUrl ?? details.metadata_url,
    metadata_id: recommendation.id,
    mal_id: recommendation.idMal ?? (details.metadata_id === recommendation.id ? details.mal_id : undefined)
  };
}
