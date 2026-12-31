import { seriesLinks, validSeriesIds } from '$lib/catalog/series';
import { currentSeason } from '$lib/catalog/presentation';
import { validCatalogRequest, type CatalogProvider, type CatalogRequest } from '$lib/catalog/providers';
import { normalizeMyAnimeListClientId } from '$lib/settings/preferences';
import {
  catalogPreviewMode, mockIndex, normalizeTitle, previewCover, previewEndDate, previewId, recentFinale, scheduleShows, series
} from '$lib/backend/preview/catalog-fixtures';
import { previewJoJo } from '$lib/backend/preview/series';
import { previewIndexSeries } from '$lib/backend/preview/releases';
import { previewTitles } from '$lib/backend/preview/titles';
import { previewSynopsis } from '$lib/backend/preview/synopses';
import type { PreviewHandlers } from '$lib/backend/preview/types';
import type {
  AnimeSeason, AniListSearchResult, AniListSeasonResponse, ScheduleShow
} from '$lib/catalog/types';

const catalogProviders: CatalogProvider[] = [
  { id: 'anilist', label: 'AniList', capabilities: ['search', 'season', 'recommendations'] },
  { id: 'myanimelist', label: 'MyAnimeList', capabilities: ['search', 'season', 'recommendations'] },
  { id: 'jikan', label: 'MyAnimeList (Jikan)', capabilities: ['search', 'season', 'recommendations'] },
  { id: 'kitsu', label: 'Kitsu', capabilities: ['search', 'season'] },
  { id: 'cinemeta', label: 'Cinemeta', category: 'general', capabilities: ['search'] }
];

function seasonIndex(season: AnimeSeason, year: number): number {
  return year * 4 + ['WINTER', 'SPRING', 'SUMMER', 'FALL'].indexOf(season);
}

function identity(show: { title: string; page: string }) {
  const id = previewId(show.page)!;
  return { id, idMal: id + 100_000, title: { romaji: show.title, userPreferred: show.title } };
}

function seasonDetails(show: ScheduleShow, index: number, offset: number) {
  return {
    ...identity(show),
    synonyms: [],
    ...previewSynopsis(show.page),
    coverImage: { extraLarge: previewCover(show.page), large: show.image_url },
    format: 'TV',
    status: offset === 1 ? 'NOT_YET_RELEASED' : offset === -1 || show.page === recentFinale ? 'FINISHED' : 'RELEASING',
    endDate: !offset && show.page === recentFinale ? previewEndDate : undefined,
    episodes: show.page === recentFinale ? 3 : 12,
    averageScore: 60 + ((index * 7) % 31),
    popularity: 1_000 - index
  };
}

function previewSeason(season: AnimeSeason, year: number): AniListSeasonResponse {
  const current = currentSeason();
  const offset = seasonIndex(season, year) - seasonIndex(current.season, current.year);
  if (Math.abs(offset) > 1) return { season, year, shows: [] };

  const selection =
    offset === 0
      ? scheduleShows
      : scheduleShows.filter((_, index) => index % 2 === (offset === -1 ? 0 : 1));
  const shows = selection.map((show, index) => ({ ...seasonDetails(show, index, offset), season, seasonYear: year }));
  const result: AniListSeasonResponse = { season, year, shows };
  if (!offset) result.shows.push({ ...previewIndexSeries, season, seasonYear: year });
  return result;
}

function previewRecommendations(ids: number[]): AniListSearchResult[] {
  const seedIds = new Set(ids);
  const current = currentSeason();
  return previewSeason(current.season, current.year).shows
    .filter((show) => !seedIds.has(show.id))
    .slice(0, 10)
    .map((show) => ({
      ...show,
      trailer: { id: 'eRsGyueVLvQ', site: 'youtube' }
    }));
}

function searchCandidates() {
  const current = currentSeason();
  return [
    previewIndexSeries,
    ...previewJoJo,
    ...previewSeason(current.season, current.year).shows,
    ...mockIndex.shows.map(identity)
  ];
}

function previewSearch(query: string): AniListSearchResult[] {
  const term = normalizeTitle(query);
  const unique = new Map<string, AniListSearchResult>();
  for (const show of searchCandidates()) {
    const title = show.title.userPreferred ?? show.title.romaji ?? '';
    if ((!term || normalizeTitle(title).includes(term)) && !unique.has(title)) unique.set(title, show);
  }
  return [...unique.values()].slice(0, 10);
}

function validateRequest(provider: string, request: CatalogRequest, myAnimeListClientId?: string): void {
  if (!catalogProviders.some((item) => item.id === provider) || !request
    || !['search', 'season', 'recommendations'].includes(request.kind)
    || (request.kind === 'search' && typeof request.query !== 'string')
    || (provider === 'myanimelist' && !normalizeMyAnimeListClientId(myAnimeListClientId))
    || !validCatalogRequest(request)) throw new Error('Invalid preview catalog request.');
  if (!catalogProviders.find((item) => item.id === provider)?.capabilities.includes(request.kind)) {
    throw new Error('This preview provider does not support the requested capability.');
  }
  const mode = catalogPreviewMode();
  if (mode === 'offline' || mode === `${provider}-offline`) {
    throw new Error('Provider unavailable in this preview scenario.');
  }
}

async function previewCatalog(provider: string, request: CatalogRequest, myAnimeListClientId?: string): Promise<unknown> {
  validateRequest(provider, request, myAnimeListClientId);
  const warnings = provider === 'jikan' || provider === 'kitsu'
    ? ['Preview alternative-provider fixture; identities remain unchanged.']
    : [];
  if (request.kind === 'search') {
    const items = provider === 'cinemeta' ? await previewTitles(request.query) : previewSearch(request.query);
    return { provider, items, warnings };
  }
  if (request.kind === 'recommendations') {
    return { provider, items: previewRecommendations(request.ids), warnings };
  }
  const season = previewSeason(request.season, request.year);
  return { provider, items: season.shows, season: season.season, year: season.year, warnings };
}

export const catalogHandlers = {
  catalog_media: ({ anilistId }) => {
    if (['offline', 'anilist-offline'].includes(catalogPreviewMode() ?? '')) {
      throw new Error('AniList is unavailable in this preview.');
    }
    if (anilistId === previewIndexSeries.id) return structuredClone(previewIndexSeries);
    const part = series.get(anilistId);
    if (part) return structuredClone(part);
    const show = mockIndex.shows.find((item) => previewId(item.page) === anilistId);
    if (!show) throw new Error('This series could not be found in the preview.');
    return {
      id: anilistId, idMal: anilistId + 100_000, title: { romaji: show.title }, format: 'TV',
      episodes: show.page === recentFinale ? 3 : 12, status: show.page === recentFinale ? 'FINISHED' : 'RELEASING'
    };
  },
  catalog_series_links: ({ ids }) => {
    if (!validSeriesIds(ids)) throw new Error('Invalid series timeline IDs.');
    if (['offline', 'anilist-offline', 'series-offline'].includes(catalogPreviewMode() ?? '')) {
      throw new Error('AniList is unavailable in this preview.');
    }
    const selected = new Set(ids);
    for (const id of ids) {
      for (const edge of series.get(id)?.relations?.edges ?? []) {
        if (edge.node) selected.add(edge.node.id);
      }
    }
    return [...selected].flatMap((id) => seriesLinks(id, series.get(id)?.relations?.edges) ?? []);
  },
  catalog_providers: () => structuredClone(catalogProviders),
  catalog_request: ({ provider, request, myAnimeListClientId }) =>
    previewCatalog(
      String(provider ?? ''),
      request,
      typeof myAnimeListClientId === 'string' ? myAnimeListClientId : undefined
    )
} satisfies Partial<PreviewHandlers>;
