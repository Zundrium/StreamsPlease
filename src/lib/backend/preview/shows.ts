import {
  catalogPreviewMode, mockIndex, previewCover, previewEndDate, previewId, recentFinale, schedule, scheduleShows, series
} from '$lib/backend/preview/catalog-fixtures';
import { requireArchive, requireProvider } from '$lib/backend/preview/providers';
import { previewSynopsis } from '$lib/backend/preview/synopses';
import { SINTEL_MAGNET } from '$lib/backend/preview/torrent';
import type { CatalogMedia, EpisodeRelease, ShowDetails } from '$lib/catalog/types';
import type { PreviewHandlers } from '$lib/backend/preview/types';

function previewReleases(title: string): EpisodeRelease[] {
  return ['03', '02', '01'].map((episode, index) => ({
    time: ['Jul 20, 2026', 'Jul 13, 2026', 'Jul 6, 2026'][index],
    release_date: ['2026-07-20T17:30:00Z', '2026-07-13T17:30:00Z', '2026-07-06T17:30:00Z'][index],
    show: title,
    episode,
    downloads: ['480', '720', '1080'].map((res) => ({ res, torrent: '', magnet: SINTEL_MAGNET }))
  }));
}

function seasonDetails(slug: string, part?: CatalogMedia): Partial<ShowDetails> {
  return {
    year: part?.seasonYear ?? 2026,
    season: part?.startDate?.month === 1 ? 'WINTER' : 'SUMMER',
    start_date: part?.startDate ?? { year: 2026, month: 7, day: 6 },
    format: 'TV',
    status: part?.status ?? (slug === recentFinale ? 'FINISHED' : 'RELEASING'),
    end_date: slug === recentFinale ? previewEndDate : undefined,
    episode_count: part?.episodes ?? (slug === recentFinale ? 3 : 12)
  };
}

function showStats() {
  return {
    duration: 24,
    average_score: 78,
    popularity: 24_800,
    source: 'MANGA',
    country_of_origin: 'JP',
    tags: [
      { id: 1, name: 'Found Family', rank: 82 },
      { id: 2, name: 'Coming of Age', rank: 74 },
      { id: 3, name: 'Urban Fantasy', rank: 68 }
    ],
    studios: { nodes: [{ id: 1, name: 'Studio Preview', isAnimationStudio: true }] }
  };
}

function streamingEpisode({ episode }: EpisodeRelease) {
  return { title: `Episode ${Number(episode)}`, site: 'Crunchyroll' };
}

function metadataFor(slug: string, id: number | undefined, part: CatalogMedia | undefined, releases: EpisodeRelease[]) {
  return {
    banner_image_url: part?.bannerImage,
    relations: part?.relations,
    trailer: { id: 'eRsGyueVLvQ', site: 'youtube' },
    genres: previewSynopsis(slug)?.genres ?? ['Anime', 'Adventure'],
    ...seasonDetails(slug, part),
    ...showStats(),
    streaming_episodes: releases.map(streamingEpisode),
    metadata_source: 'AniList',
    metadata_id: id,
    mal_id: id ? id + 100_000 : undefined
  };
}

function showDetails(slug: string, title: string, imageUrl: string, releases: EpisodeRelease[]) {
  return {
    title,
    slug,
    image_url: imageUrl,
    synopsis: previewSynopsis(slug)?.description ??
      'Representative browser-preview episodes use the legal Sintel torrent fixture and do not contact external providers.',
    batch: {},
    episode: Object.fromEntries(releases.map((release) => [`${title} - ${release.episode}`, release]))
  };
}

function previewShow(slug: string, anilistId?: number, includeMetadata = true): ShowDetails {
  const id = anilistId ?? previewId(slug);
  const part = id && includeMetadata ? series.get(id) : undefined;
  const scheduled = scheduleShows.find((show) => show.page === slug);
  const indexed = mockIndex.shows.find((show) => show.page === slug);
  const title = scheduled?.title ?? indexed?.title ?? slug.split('-').join(' ');
  const releases = previewReleases(title);
  const online = includeMetadata && !['offline', 'anilist-offline'].includes(catalogPreviewMode() ?? '');
  const metadata: Partial<ShowDetails> = online ? metadataFor(slug, id, part, releases) : {};
  const cover = metadata.metadata_id && (part?.coverImage?.extraLarge ?? previewCover(slug));
  const image = cover || scheduled?.image_url || '';
  return { ...showDetails(slug, title, image, releases), ...metadata };
}

export const showHandlers = {
  provider_schedule: ({ provider, timezone }) => {
    requireProvider(provider, 'schedule');
    if (catalogPreviewMode() === 'schedule-offline') throw new Error('The preview schedule is unavailable.');
    return { tz: String(timezone ?? 'Europe/Amsterdam'), schedule };
  },
  provider_index: ({ provider }) => {
    requireProvider(provider, 'archive');
    if (catalogPreviewMode() === 'archive-offline') throw new Error('Example Archive is unavailable in this preview.');
    return mockIndex;
  },
  provider_show: ({ page, anilistId, includeMetadata }) => {
    requireArchive();
    return previewShow(
      String(page ?? ''),
      typeof anilistId === 'number' ? anilistId : undefined,
      includeMetadata !== false
    );
  }
} satisfies Partial<PreviewHandlers>;
