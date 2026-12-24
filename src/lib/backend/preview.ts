import manifest from '../../../package.json' with { type: 'json' };
import { seriesLinks, validSeriesIds } from '$lib/catalog/series';
import { currentSeason } from '$lib/catalog/presentation';
import { validCatalogRequest, type CatalogProvider, type CatalogRequest } from '$lib/catalog/providers';
import { PreviewSocial } from '$lib/backend/preview-social';
import { previewJoJo, previewSeries } from '$lib/backend/preview-series';
import { previewSynopsis } from '$lib/backend/preview-synopses';
import { PreviewRoom } from '$lib/backend/preview-room';
import type { RoomChannel } from '$lib/room/protocol';
import { DEFAULT_SETTINGS, normalizeMyAnimeListClientId } from '$lib/settings';
import { captureProfile, profilePreferences, profileToken, serializeProfile } from '$lib/sync/profile';
import type {
  BackendArgs,
  BackendArgsTuple,
  BackendCommand,
  BackendResult
} from '$lib/backend/commands';
import type {
  DevicePlayback,
  AnimeSeason,
  AniListSearchResult,
  AniListSeasonResponse,
  MalRating,
  ProfileLink,
  NyaaRelease,
  SeedingEpisode,
  SeedingOverview,
  SubsPleaseIndexResponse,
  SubsPleaseScheduleResponse,
  SubsPleaseScheduleShow,
  SubsPleaseShowResponse,
  TorrentDetails
} from '$lib/types';

export const SINTEL_MAGNET =
  'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=wss%3A%2F%2Ftracker.openwebtorrent.com&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F';

const mockDetails: TorrentDetails = {
  id: 7,
  info_hash: '08ada5a7a6183aae1e09d831df6748d566095a10',
  name: 'Sintel — Open Movie',
  output_folder: 'StreamsPlease / media',
  files: [
    {
      name: 'Sintel.2010.1080p.mkv',
      components: ['Sintel.2010.1080p.mkv'],
      length: 1_294_727_168,
      included: true
    },
    {
      name: 'Sintel.en.ass',
      components: ['Sintel.en.ass'],
      length: 84_200,
      included: true
    }
  ]
};

const schedule: SubsPleaseScheduleResponse['schedule'] = {
  Monday: [
    { title: 'Grand Blue S3', page: 'grand-blue-s3', image_url: '/wp-content/uploads/2026/07/158194.jpg', time: '17:30' },
    { title: 'World Is Dancing', page: 'world-is-dancing', image_url: '/wp-content/uploads/2026/07/158709.jpg', time: '15:30' },
    { title: 'LIAR GAME', page: 'liar-game', image_url: '/wp-content/uploads/2026/04/156078.jpg', time: '18:00' }
  ],
  Tuesday: [
    { title: 'Kimi ga Shinu made Koi wo Shitai', page: 'kimi-ga-shinu-made-koi-wo-shitai', image_url: '/wp-content/uploads/2026/07/158712.jpg', time: '14:30' },
    { title: 'Sora wa Akai Kawa no Hotori', page: 'sora-wa-akai-kawa-no-hotori', image_url: '/wp-content/uploads/2026/07/158138.jpg', time: '19:40' },
    { title: 'Yoroi Shin Den Samurai Troopers', page: 'yoroi-shin-den-samurai-troopers', image_url: '/wp-content/uploads/2026/01/153952-1.jpg', time: '17:00' }
  ],
  Wednesday: [
    { title: 'Youjo Senki S2', page: 'youjo-senki-s2', image_url: '/wp-content/uploads/2026/07/158371.jpg', time: '15:30' },
    { title: 'Clevatess S2', page: 'clevatess-s2', image_url: '/wp-content/uploads/2026/07/157105.jpg', time: '14:00' },
    { title: 'Lv999 no Murabito', page: 'lv999-no-murabito', image_url: '/wp-content/uploads/2026/07/158400.jpg', time: '18:00' }
  ],
  Thursday: [
    { title: 'Bungou Stray Dogs Wan! S2', page: 'bungou-stray-dogs-wan-s2', image_url: '/wp-content/uploads/2026/07/157071.jpg', time: '14:40' },
    { title: 'BanG Dream! Yumemita', page: 'bang-dream-yumemita', image_url: '/wp-content/uploads/2026/07/158693.jpg', time: '16:00' },
    { title: 'Reiwa no Dara-san', page: 'reiwa-no-dara-san', image_url: '/wp-content/uploads/2026/07/155761.jpg', time: '14:30' }
  ],
  Friday: [
    { title: 'Tensei Shitara Slime Datta Ken S4', page: 'tensei-shitara-slime-datta-ken-s4', image_url: '/wp-content/uploads/2026/04/156389.jpg', time: '17:00' },
    { title: 'Nige Jouzu no Wakagimi S2', page: 'nige-jouzu-no-wakagimi-s2', image_url: '/wp-content/uploads/2026/07/156329.jpg', time: '18:00' },
    { title: 'Hell Mode S2', page: 'hell-mode-s2', image_url: '/wp-content/uploads/2026/07/156314.jpg', time: '18:30' }
  ],
  Saturday: [
    { title: 'Black Torch', page: 'black-torch', image_url: '/wp-content/uploads/2026/07/158363.jpg', time: '15:00' },
    { title: 'Yomi no Tsugai', page: 'yomi-no-tsugai', image_url: '/wp-content/uploads/2026/04/156397.jpg', time: '18:00' },
    { title: 'Honzuki no Gekokujou S4', page: 'honzuki-no-gekokujou-s4', image_url: '/wp-content/uploads/2026/04/155054.jpg', time: '11:30' }
  ],
  Sunday: [
    { title: 'Mushoku Tensei S3', page: 'mushoku-tensei-s3', image_url: '/wp-content/uploads/2026/07/158340.jpg', time: '17:00' },
    { title: 'One Piece', page: 'one-piece', image_url: '/wp-content/uploads/2020/10/73245.jpg', time: '18:00' },
    { title: 'Digimon Beatbreak', page: 'digimon-beatbreak', image_url: '/wp-content/uploads/2025/10/151242.jpg', time: '05:00' }
  ]
};

const previewCovers = new Map([
  ['grand-blue-s3', 'bx199111-gBSuBG61ElcW.jpg'],
  ['world-is-dancing', 'bx206521-ecJuDgjth84C.png'],
  ['liar-game', 'bx197754-Q5KqcUhIdypp.png'],
  ['kimi-ga-shinu-made-koi-wo-shitai', 'bx187260-WW5RBa5NINRP.jpg'],
  ['sora-wa-akai-kawa-no-hotori', 'bx207809-cpS7CAyjN7iP.jpg'],
  ['yoroi-shin-den-samurai-troopers', 'bx194318-V3STmm4wutVQ.jpg'],
  ['youjo-senki-s2', 'bx135865-T7XIPMAbqcxN.png'],
  ['clevatess-s2', 'bx198946-IGXmbqBEYRYD.jpg'],
  ['lv999-no-murabito', 'bx197715-KLFLxU24U1uL.png'],
  ['bungou-stray-dogs-wan-s2', 'bx201667-oqaW97DQ7HUj.jpg'],
  ['bang-dream-yumemita', 'bx198376-sc5qcFv0RSH9.jpg'],
  ['reiwa-no-dara-san', 'bx203880-lnruKftb27Nr.png'],
  ['tensei-shitara-slime-datta-ken-s4', 'bx182205-q2AeO1owuQbO.jpg'],
  ['nige-jouzu-no-wakagimi-s2', 'bx182616-DymJCBpkR4qs.jpg'],
  ['hell-mode-s2', 'bx209983-sFOcKyqMufxb.jpg'],
  ['black-torch', 'bx187538-fXVXKYUA3VV6.jpg'],
  ['yomi-no-tsugai', 'bx195600-moI0UFArtOme.jpg'],
  ['honzuki-no-gekokujou-s4', 'bx171110-7zOdInS6DQNL.jpg'],
  ['mushoku-tensei-s3', 'bx178789-hNXjKFzUq7mk.jpg'],
  ['one-piece', 'bx21-ELSYx3yMPcKM.jpg'],
  ['digimon-beatbreak', 'bx188388-aXx9fsnvezBf.jpg']
]);

function previewCover(slug: string): string | undefined {
  const file = previewCovers.get(slug);
  return file ? `https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/${file}` : undefined;
}

const scheduleShows = Object.values(schedule).flat().filter(
  (show): show is SubsPleaseScheduleShow => Boolean(show)
);

const mockIndex: SubsPleaseIndexResponse = {
  shows: [
    ...scheduleShows.map(({ title, page }) => ({ title, page })),
    { title: 'Mushoku Tensei', page: 'mushoku-tensei' },
    { title: 'Mushoku Tensei S2', page: 'mushoku-tensei-s2' }
  ]
};

function previewId(slug: string): number | undefined {
  const index = mockIndex.shows.findIndex((show) => show.page === slug);
  return index < 0 ? undefined : 900_000 + index;
}

const series = previewSeries(previewId);

function seasonIndex(season: AnimeSeason, year: number): number {
  return year * 4 + ['WINTER', 'SPRING', 'SUMMER', 'FALL'].indexOf(season);
}

function normalizeTitle(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const recentFinale = 'sora-wa-akai-kawa-no-hotori';
const finaleDate = new Date(Date.now() - 2 * 86_400_000);
const previewEndDate = {
  year: finaleDate.getFullYear(), month: finaleDate.getMonth() + 1, day: finaleDate.getDate()
};

function previewSeason(season: AnimeSeason, year: number): AniListSeasonResponse {
  const current = currentSeason();
  const offset = seasonIndex(season, year) - seasonIndex(current.season, current.year);
  if (Math.abs(offset) > 1) return { season, year, shows: [] };

  const selection =
    offset === 0
      ? scheduleShows
      : scheduleShows.filter((_, index) => index % 2 === (offset === -1 ? 0 : 1));
  const result: AniListSeasonResponse = {
    season,
    year,
    shows: selection.map((show, index) => ({
      id: previewId(show.page)!,
      idMal: previewId(show.page)! + 100_000,
      title: { romaji: show.title, userPreferred: show.title },
      synonyms: [],
      ...previewSynopsis(show.page),
      coverImage: { extraLarge: previewCover(show.page), large: show.image_url },
      season,
      seasonYear: year,
      format: 'TV',
      status: offset === 1 ? 'NOT_YET_RELEASED' : offset === -1 || show.page === recentFinale ? 'FINISHED' : 'RELEASING',
      endDate: !offset && show.page === recentFinale ? previewEndDate : undefined,
      episodes: show.page === recentFinale ? 3 : 12,
      averageScore: 60 + ((index * 7) % 31),
      popularity: 1_000 - index
    }))
  };
  if (!offset) result.shows.push({ ...previewNyaaSeries, season, seasonYear: year });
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

const previewPackHash = 'f'.repeat(40);
const previewPackId = 123456;
const unavailablePackHash = 'e'.repeat(40);
const previewNyaaSeries: AniListSearchResult = {
  id: 213457,
  idMal: 313457,
  title: { english: 'Fool Night', romaji: 'Fool Night', native: 'フールナイト' },
  description: 'In a world without sunlight, humanity survives by turning people into plants. Toshiro must decide what he is willing to give up.',
  coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx213457-gN5p1GZjK3zi.jpg' },
  bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/213457-5Y8ybSHL7utP.jpg',
  season: 'FALL', seasonYear: 2026, status: 'FINISHED', episodes: 12, format: 'ONA',
  averageScore: 82, genres: ['Drama', 'Sci-Fi', 'Thriller']
};

function previewNyaa(query: string): NyaaRelease[] {
  if (catalogPreviewMode() === 'nyaa-offline') throw new Error('Nyaa.si is unavailable in this preview.');
  const term = normalizeTitle(query);
  const releases = [
    { title: '[Preview] Fool Night S01 [1080p][MultiSub] [BATCH]', infoHash: previewPackHash, torrentId: previewPackId },
    { title: '[Preview] Black Torch - 03 [1080p]', infoHash: 'a'.repeat(40) },
    { title: '[Preview] Black Torch - 04 [720p]', infoHash: 'b'.repeat(40) }
  ];
  if (catalogPreviewMode() === 'nyaa-retry') {
    releases.push({ title: '[Preview] Fool Night - 01 ~ 12 [1080p] [BATCH]', infoHash: unavailablePackHash, torrentId: 123457 });
  }
  return releases.filter(({ title }) => normalizeTitle(title).includes(term)).map((item) => ({
    ...item, seeders: 42, trusted: true, remake: false, publishedAt: '2026-11-26T12:00:00Z'
  }));
}

function previewSearch(query: string): AniListSearchResult[] {
  const term = normalizeTitle(query);
  const current = currentSeason();
  const candidates = [
    previewNyaaSeries,
    ...previewJoJo,
    ...previewSeason(current.season, current.year).shows,
    ...mockIndex.shows.map((show) => ({
      id: previewId(show.page)!,
      idMal: previewId(show.page)! + 100_000,
      title: { romaji: show.title, userPreferred: show.title }
    }))
  ];
  const unique = new Map<string, AniListSearchResult>();
  for (const show of candidates) {
    const title = show.title.userPreferred ?? show.title.romaji ?? '';
    if ((!term || normalizeTitle(title).includes(term)) && !unique.has(title)) unique.set(title, show);
  }
  return [...unique.values()].slice(0, 10);
}

function previewShow(slug: string, anilistId?: number, includeMetadata = true): SubsPleaseShowResponse {
  const id = anilistId ?? previewId(slug);
  const part = id && includeMetadata ? series.get(id) : undefined;
  const scheduled = scheduleShows.find((show) => show.page === slug);
  const indexed = mockIndex.shows.find((show) => show.page === slug);
  const title = scheduled?.title ?? indexed?.title ?? slug.split('-').join(' ');
  const releases = ['03', '02', '01'].map((episode, index) => ({
    time: ['Jul 20, 2026', 'Jul 13, 2026', 'Jul 6, 2026'][index],
    release_date: ['2026-07-20T17:30:00Z', '2026-07-13T17:30:00Z', '2026-07-06T17:30:00Z'][index],
    show: title,
    episode,
    downloads: ['480', '720', '1080'].map((res) => ({ res, torrent: '', magnet: SINTEL_MAGNET }))
  }));
  const metadata = includeMetadata && !['offline', 'anilist-offline'].includes(catalogPreviewMode() ?? '')
    ? {
        banner_image_url: part?.bannerImage,
        relations: part?.relations,
        trailer: { id: 'eRsGyueVLvQ', site: 'youtube' },
        genres: previewSynopsis(slug)?.genres ?? ['Anime', 'Adventure'],
        year: part?.seasonYear ?? 2026,
        season: (part?.startDate?.month === 1 ? 'WINTER' : 'SUMMER') as AnimeSeason,
        start_date: part?.startDate ?? { year: 2026, month: 7, day: 6 },
        format: 'TV',
        status: part?.status ?? (slug === recentFinale ? 'FINISHED' : 'RELEASING'),
        end_date: slug === recentFinale ? previewEndDate : undefined,
        episode_count: part?.episodes ?? (slug === recentFinale ? 3 : 12),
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
        studios: { nodes: [{ id: 1, name: 'Studio Preview', isAnimationStudio: true }] },
        streaming_episodes: releases.map((release) => ({
          title: `Episode ${Number(release.episode)}`,
          site: 'Crunchyroll'
        })),
        metadata_source: 'AniList',
        metadata_id: id,
        mal_id: id ? id + 100_000 : undefined
      }
    : {};

  return {
    title,
    slug,
    subsplease_id: Math.abs(
      [...slug].reduce((total, character) => (total * 31 + character.charCodeAt(0)) | 0, 17)
    ),
    image_url: (metadata.metadata_id && (part?.coverImage?.extraLarge ?? previewCover(slug))) || scheduled?.image_url || '',
    synopsis: previewSynopsis(slug)?.description ??
      'Representative browser-preview episodes use the legal Sintel torrent fixture and do not contact external providers.',
    batch: {},
    episode: Object.fromEntries(releases.map((release) => [`${title} - ${release.episode}`, release])),
    ...metadata
  };
}

const catalogProviders: CatalogProvider[] = [
  { id: 'anilist', label: 'AniList', capabilities: ['search', 'season', 'recommendations'] },
  { id: 'myanimelist', label: 'MyAnimeList', capabilities: ['search', 'season', 'recommendations'] },
  { id: 'jikan', label: 'MyAnimeList (Jikan)', capabilities: ['search', 'season', 'recommendations'] },
  { id: 'kitsu', label: 'Kitsu', capabilities: ['search', 'season'] }
];

function catalogPreviewMode(): string | null {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('catalogPreview');
}

function previewCatalog(
  provider: string,
  request: CatalogRequest,
  myAnimeListClientId?: string
): unknown {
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
  const warnings = provider === 'jikan' || provider === 'kitsu'
    ? ['Preview alternative-provider fixture; identities remain unchanged.']
    : [];
  if (request.kind === 'search') return { provider, items: previewSearch(request.query), warnings };
  if (request.kind === 'recommendations') {
    return { provider, items: previewRecommendations(request.ids), warnings };
  }
  const season = previewSeason(request.season, request.year);
  return { provider, items: season.shows, season: season.season, year: season.year, warnings };
}

let mockStartedAt = Date.now();
let mockFileId = 0;
let mockFiles = mockDetails.files ?? [];

const GIB = 1024 ** 3;
const previewSeedingStartedAt = Date.now();
let previewTargetRatio = 1.5;
let previewUploadLimitBps: number | null = null;
const previewSeedingEpisodes: SeedingEpisode[] = [
  {
    infoHash: '08ada5a7a6183aae1e09d831df6748d566095a10',
    name: 'Sintel.2010.1080p.mkv',
    status: 'seeding',
    sizeBytes: 1_294_727_168,
    downloadedBytes: 1_294_727_168,
    uploadedBytes: 1_120_000_000,
    ratio: 0,
    uploadSpeedMbps: 0.42,
    peers: 6,
    addedAt: previewSeedingStartedAt - 26 * 60_000,
    lastActiveAt: previewSeedingStartedAt - 4 * 60_000
  },
  {
    infoHash: '1f3c5a7b9d0e2f4a6c8e0b1d3f5a7c9e1b3d5f70',
    name: '[SubsPlease] Grand Blue S3 - 03 (1080p).mkv',
    status: 'seeding',
    sizeBytes: 1_446_000_000,
    downloadedBytes: 1_446_000_000,
    uploadedBytes: 402_000_000,
    ratio: 0,
    uploadSpeedMbps: 0.18,
    peers: 3,
    addedAt: previewSeedingStartedAt - 3 * 3_600_000,
    lastActiveAt: previewSeedingStartedAt - 2 * 3_600_000
  },
  {
    infoHash: '2a4c6e8f0b1d3f5a7c9e1b3d5f7092b4d6f8a0c2',
    name: '[SubsPlease] Black Torch - 02 (720p).mkv',
    status: 'partial',
    sizeBytes: 731_000_000,
    downloadedBytes: 214_000_000,
    uploadedBytes: 18_400_000,
    ratio: 0,
    uploadSpeedMbps: 0,
    peers: 0,
    addedAt: previewSeedingStartedAt - 26 * 3_600_000,
    lastActiveAt: previewSeedingStartedAt - 25 * 3_600_000
  }
];

function previewSeedingOverview(): SeedingOverview {
  const elapsed = (Date.now() - previewSeedingStartedAt) / 1000;
  const episodes = previewSeedingEpisodes.map((episode) => {
    const uploadedBytes = episode.uploadedBytes + elapsed * episode.uploadSpeedMbps * 1024 ** 2;
    return { ...episode, uploadedBytes, ratio: uploadedBytes / episode.sizeBytes };
  });
  return {
    targetRatio: previewTargetRatio,
    defaultTargetRatio: 1.5,
    cacheLimitBytes: 10 * GIB,
    cacheUsedBytes: episodes.reduce((total, episode) => total + episode.sizeBytes, 0),
    totalUploadedBytes: episodes.reduce((total, episode) => total + episode.uploadedBytes, 0),
    uploadSpeedMbps: episodes.reduce((total, episode) => total + episode.uploadSpeedMbps, 0),
    uploadLimitBps: previewUploadLimitBps,
    episodes
  };
}

const previewSocial = new PreviewSocial();
const previewRoom = new PreviewRoom({
  magnet: SINTEL_MAGNET,
  title: 'Grand Blue S3',
  episode: '03',
  slug: 'grand-blue-s3',
  anilistId: previewId('grand-blue-s3'),
  imageUrl: '/wp-content/uploads/2026/07/158194.jpg',
  quality: '1080'
});

function downloadRatings(ratings: MalRating[]): boolean {
  if (typeof document === 'undefined') return false;
  const xml = document.implementation.createDocument(null, 'myanimelist');
  function append(parent: Element, name: string, value?: string | number) {
    const node = xml.createElement(name);
    if (value !== undefined) node.textContent = String(value);
    parent.append(node);
    return node;
  }
  const info = append(xml.documentElement, 'myinfo');
  append(info, 'user_export_type', 1);
  append(info, 'user_total_anime', ratings.length);
  for (const row of ratings) {
    const anime = append(xml.documentElement, 'anime');
    append(anime, 'series_animedb_id', row.malId);
    append(anime, 'series_title', row.title);
    append(anime, 'series_episodes', row.episodes);
    append(anime, 'my_watched_episodes', row.watched);
    append(anime, 'my_status', row.listStatus);
    append(anime, 'my_score', row.score);
    append(anime, 'my_start_date', '0000-00-00');
    append(anime, 'my_finish_date', '0000-00-00');
    append(anime, 'update_on_import', 0);
  }
  const file = new Blob([new XMLSerializer().serializeToString(xml)], { type: 'application/xml' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'streamsplease-ratings.xml';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}

type PreviewHandlers = {
  [K in BackendCommand]: (args: BackendArgs<K>) => BackendResult<K>;
};

let demoLink: ProfileLink | null = null;
let demoProfile = '';
let demoRevision = 0;
let demoEvents: RoomChannel | undefined;
let demoPairing: ReturnType<typeof setTimeout> | undefined;
const demoPlayback: DevicePlayback = {
  media: { magnet: SINTEL_MAGNET, title: 'Sintel', episode: '03', slug: 'sintel', imageUrl: '', quality: '1080' },
  playing: true, position: 754, duration: 1_420, speed: 1
};
const demoStarted = Date.now();
let demoPausedAt = 0;
const DEMO_CODE = 'spdevice1:preview#preview';

function linkDemo(device: string): ProfileLink {
  const devices = [...demoLink?.devices ?? [], { id: device.toLowerCase() + '-' + Date.now(), name: device }];
  demoLink = { id: JSON.parse(demoProfile).id, name: '', devices };
  return demoLink;
}

function demoModules(): string {
  const size = 41;
  const fromFinder = (value: number) => Math.abs(Math.min(value, size - 1 - value) - 3);
  return Array.from({ length: size * size }, (_, index) => {
    const x = index % size;
    const y = Math.floor(index / size);
    const ring = Math.max(fromFinder(x), fromFinder(y));
    if (ring <= 4 && Math.min(x, y) < size / 2) return ring === 2 || ring === 4 ? '0' : '1';
    return (x * 7 + y * 13 + x * y) % 5 < 2 ? '1' : '0';
  }).join('');
}

const previewHandlers: PreviewHandlers = {
  mobile_events: () => undefined,
  mobile_player: ({ action }) => action.type === 'buffering' ? false : action.type === 'position' ? 0 : null,
  profile_status: () => demoLink,
  profile_select: ({ initial }) => {
    clearTimeout(demoPairing);
    if (initial) {
      demoProfile = initial;
      demoRevision++;
    }
    if (!demoProfile) throw new Error('Create a preview profile first.');
    demoLink = { id: JSON.parse(demoProfile).id, name: 'StreamsPlease.profile.json (preview)' };
    return demoLink;
  },
  profile_read: ({ id }) => {
    if (demoLink?.id !== id) throw new Error('The preview profile is disconnected.');
    return { contents: demoProfile, revision: String(demoRevision) };
  },
  profile_write: ({ id, expected, contents }) => {
    if (demoLink?.id !== id || expected !== String(demoRevision)) return false;
    demoProfile = contents;
    demoRevision++;
    return true;
  },
  profile_disconnect: () => {
    clearTimeout(demoPairing);
    demoLink = null;
  },
  device_listen: ({ onEvent }) => { demoEvents = onEvent; },
  device_pair: ({ initial }) => {
    if (!demoLink) demoProfile = initial;
    clearTimeout(demoPairing);
    demoPairing = setTimeout(() => {
      linkDemo('Phone');
      demoEvents?.onmessage({ type: 'linked' });
    }, 6_000);
    return { code: DEMO_CODE, modules: demoModules(), expiresIn: 300 };
  },
  device_pair_stop: () => clearTimeout(demoPairing),
  device_link: ({ code }) => {
    if (!code.startsWith('spdevice1:')) {
      throw new Error('This is not a StreamsPlease device code. Show the QR code on your other device.');
    }
    demoProfile ||= serializeProfile(captureProfile(undefined, {
      library: [], ratings: [], preferences: profilePreferences(DEFAULT_SETTINGS, true)
    }, profileToken(), profileToken(), 0));
    return linkDemo('Desktop');
  },
  device_scan: () => DEMO_CODE,
  device_remove: ({ device }) => {
    const devices = demoLink?.devices?.filter((known) => known.id !== device) ?? [];
    demoLink = demoLink && devices.length ? { ...demoLink, devices } : null;
    if (!demoLink) clearTimeout(demoPairing);
    return demoLink;
  },
  device_playing: () => ({
    ...demoPlayback, playing: !demoPausedAt,
    position: Math.min(demoPlayback.duration, demoPlayback.position + ((demoPausedAt || Date.now()) - demoStarted) / 1_000)
  }),
  device_pause: () => { demoPausedAt ||= Date.now(); },
  runtime_info: () => ({
    appVersion: `${manifest.version} (preview)`,
    engine: 'librqbit',
    engineVersion: '8.1.1-demo',
    streamPort: 42420,
    downloadDir: 'StreamsPlease / media',
    mpvAvailable: true,
    mpvVersion: 'mpv 0.40 (UI preview)',
    trailerAvailable: true,
    trailerRuntimeVersion: 'Browser embed (UI preview)'
  }),
  check_for_update: () => ({ status: 'upToDate' }),
  install_update: () => undefined,
  add_magnet: ({ magnet, episode }) => {
    if (!String(magnet ?? '').startsWith('magnet:?')) throw new Error('Enter a valid magnet link.');
    mockStartedAt = Date.now();
    mockFileId = 0;
    mockFiles = mockDetails.files ?? [];
    const source = magnet.split('&')[0];
    if (source === 'magnet:?xt=urn:btih:' + unavailablePackHash && catalogPreviewMode() === 'nyaa-retry') {
      throw new Error('No peers provided the episode file list in time. Try again or choose another release.');
    }
    if (source === 'magnet:?xt=urn:btih:' + previewPackHash) {
      if (!episode || !/^(?:0?[1-9]|1[0-2])$/.test(episode)) throw new Error('Choose an episode from this pack.');
      mockFileId = Number(episode) - 1;
      mockFiles = Array.from({ length: 12 }, (_, index) => {
        const name = `Fool Night - ${String(index + 1).padStart(2, '0')}.mkv`;
        return { name, components: [name], included: index === mockFileId, length: index === 10 ? 480_000_000 : 360_000_000 };
      });
      const details = { ...mockDetails, info_hash: previewPackHash, name: 'Fool Night', files: mockFiles };
      return { id: 7, details, output_folder: details.output_folder };
    }
    return { id: 7, details: mockDetails, output_folder: mockDetails.output_folder };
  },
  stream_url: ({ id, fileId }) => `http://127.0.0.1:42420/torrents/${id}/stream/${fileId}`,
  torrent_status: () => {
    const elapsed = (Date.now() - mockStartedAt) / 1000;
    const total = mockFiles[mockFileId].length;
    const progress = Math.min(total, 92_000_000 + elapsed * 3_800_000);
    const start = mockFiles.slice(0, mockFileId).reduce((sum, file) => sum + file.length, 0);
    const pieces = Math.ceil(mockFiles.reduce((sum, file) => sum + file.length, 0) / 2 ** 20);
    return {
      state: 'live', file_progress: mockFiles.map((_, index) => index === mockFileId ? progress : 0), progress_bytes: progress,
      uploaded_bytes: elapsed * 210_000, total_bytes: total, finished: progress === total,
      pieces: Array.from({ length: pieces }, (_, index) => index >= Math.floor(start / 2 ** 20) && index * 2 ** 20 < start + progress),
      live: {
        download_speed: { mbps: 3.8, human_readable: '3.80 MiB/s' },
        upload_speed: { mbps: 0.21, human_readable: '0.21 MiB/s' },
        snapshot: { peer_stats: { live: 18, seen: 42, connecting: 3 } }
      }
    };
  },
  release_torrent: () => undefined,
  transfer_speeds: () => {
    const wobble = (Math.sin(Date.now() / 2_400) + 1) / 2;
    const uploadMbps = previewSeedingEpisodes.reduce((total, episode) => total + episode.uploadSpeedMbps, 0);
    const uploadLimitMbps = previewUploadLimitBps === null ? Infinity : previewUploadLimitBps / 1024 ** 2;
    return {
      downloadMbps: 2.6 + wobble * 2.4,
      uploadMbps: Math.min(uploadLimitMbps, uploadMbps * (0.8 + wobble * 0.4))
    };
  },
  remove_torrent: ({ infoHash }) => {
    const index = previewSeedingEpisodes.findIndex((episode) => episode.infoHash === infoHash);
    if (index < 0) throw new Error('This episode is no longer cached.');
    previewSeedingEpisodes.splice(index, 1);
  },
  seeding_overview: () => previewSeedingOverview(),
  set_seeding_target_ratio: ({ ratio }) => {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0.5 || ratio > 10) {
      throw new Error('Choose a seeding ratio between 0.5 and 10.');
    }
    previewTargetRatio = Math.round(ratio * 100) / 100;
    return previewSeedingOverview();
  },
  set_seeding_upload_limit: ({ bytesPerSecond }) => {
    if (
      bytesPerSecond !== null &&
      (typeof bytesPerSecond !== 'number' ||
        !Number.isInteger(bytesPerSecond) ||
        bytesPerSecond < 64 * 1024 ||
        bytesPerSecond > 1024 ** 3)
    ) {
      throw new Error('Choose an upload limit between 64 KiB/s and 1024 MiB/s, or remove the limit.');
    }
    previewUploadLimitBps = bytesPerSecond;
    return previewSeedingOverview();
  },
  subsplease_schedule: ({ timezone }) => ({ tz: String(timezone ?? 'Europe/Amsterdam'), schedule }),
  episode_segments: ({ duration }) => duration === 888 ? [
    { kind: 'opening', start: 22, end: 112 },
    { kind: 'ending', start: 780, end: 870 }
  ] : [],
  subsplease_index: () => {
    if (catalogPreviewMode() === 'subsplease-offline') throw new Error('SubsPlease is unavailable in this preview.');
    return mockIndex;
  },
  nyaa_search: ({ query }) => previewNyaa(query),
  nyaa_pack_episodes: ({ torrentId, infoHash }) => {
    if (!(torrentId === previewPackId && infoHash === previewPackHash)
      && !(torrentId === 123457 && infoHash === unavailablePackHash)) throw new Error('Unknown preview torrent.');
    return Array.from({ length: 12 }, (_, i) => i + 1);
  },
  catalog_media: ({ anilistId }) => {
    if (['offline', 'anilist-offline'].includes(catalogPreviewMode() ?? '')) {
      throw new Error('AniList is unavailable in this preview.');
    }
    if (anilistId === previewNyaaSeries.id) return structuredClone(previewNyaaSeries);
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
  subsplease_show: ({ slug, anilistId, includeMetadata }) =>
    previewShow(
      String(slug ?? ''),
      typeof anilistId === 'number' ? anilistId : undefined,
      includeMetadata !== false
    ),
  catalog_providers: () => structuredClone(catalogProviders),
  catalog_request: ({ provider, request, myAnimeListClientId }) =>
    previewCatalog(
      String(provider ?? ''),
      request,
      typeof myAnimeListClientId === 'string' ? myAnimeListClientId : undefined
    ),
  export_library_file: () => false,
  import_library_file: () => null,
  rating_mappings: ({ source, ids }) => {
    const known = [previewNyaaSeries.id, ...series.keys(), ...mockIndex.shows.map((show) => previewId(show.page)!)];
    return [...new Set(known)].filter((id) => id && ids.includes(source === 'anilist' ? id : id + 100_000))
      .map((anilistId) => ({ anilistId, malId: anilistId + 100_000 }));
  },
  export_mal_ratings: ({ ratings }) => downloadRatings(ratings),
  social_profile: ({ onEvent }) => previewSocial.init(onEvent),
  social_update: () => undefined,
  social_online: () => previewSocial.online(),
  social_contact: ({ code, action }) => previewSocial.contact(code, action, (person) => previewRoom.inviteFriend(person)),
  social_answer: ({ id, accepted }) => previewSocial.answer(id, accepted),
  social_remove: ({ code }) => previewSocial.remove(code),
  room_host: (args) => {
    previewSocial.online();
    return previewRoom.host(args, previewSocial.simulateGuests);
  },
  room_join: (args) => {
    const result = previewRoom.join(args);
    previewSocial.setActive(true);
    return result;
  },
  room_send: (args) => previewRoom.send(args),
  room_remove: (args) => previewRoom.remove(args),
  room_lock: (args) => previewRoom.lock(args),
  room_leave: () => {
    previewSocial.setActive(false);
    previewRoom.leave();
  }
};

export async function callPreviewBackend<K extends BackendCommand>(
  name: K,
  ...[args]: BackendArgsTuple<K>
): Promise<BackendResult<K>> {
  await new Promise((resolve) => setTimeout(resolve, name === 'add_magnet' ? 650 : 80));
  if (!Object.hasOwn(previewHandlers, name)) {
    throw new Error(`The browser preview does not implement ${String(name)}.`);
  }
  const handler = previewHandlers[name] as (args: BackendArgs<K>) => BackendResult<K>;
  return handler((args ?? {}) as BackendArgs<K>);
}
