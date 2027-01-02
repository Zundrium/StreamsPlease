import { catalogPreviewMode, normalizeTitle } from '$lib/backend/preview/catalog-fixtures';
import type { AniListSearchResult } from '$lib/catalog/types';
import type { SearchRelease } from '$lib/torrent/types';
import { PREVIEW_FILMS, requireProvider } from '$lib/backend/preview/providers';
import { scenario } from '$lib/backend/preview/nearby';
import type { PreviewHandlers } from '$lib/backend/preview/types';

export const previewPackHash = 'f'.repeat(40);
const previewPackId = '123456';
const unavailablePackId = '123457';
export const unavailablePackHash = 'e'.repeat(40);
export const previewIndexSeries: AniListSearchResult = {
  id: 213457,
  idMal: 313457,
  title: { english: 'Fool Night', romaji: 'Fool Night', native: 'フールナイト' },
  description: 'In a world without sunlight, humanity survives by turning people into plants. Toshiro must decide what he is willing to give up.',
  coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx213457-gN5p1GZjK3zi.jpg' },
  bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/213457-5Y8ybSHL7utP.jpg',
  season: 'FALL', seasonYear: 2026, status: 'FINISHED', episodes: 12, format: 'ONA',
  averageScore: 82, genres: ['Drama', 'Sci-Fi', 'Thriller']
};

function previewRows(): Pick<SearchRelease, 'title' | 'infoHash' | 'torrentId'>[] {
  const releases = [
    { title: '[Preview] Fool Night S01 [1080p][MultiSub] [BATCH]', infoHash: previewPackHash, torrentId: previewPackId },
    { title: '[Preview] Black Torch - 03 [1080p]', infoHash: 'a'.repeat(40) },
    { title: '[Preview] Black Torch - 04 [720p]', infoHash: 'b'.repeat(40) }
  ];
  if (catalogPreviewMode() === 'index-retry') {
    releases.push({ title: '[Preview] Fool Night - 01 ~ 12 [1080p] [BATCH]', infoHash: unavailablePackHash, torrentId: unavailablePackId });
  }
  return releases;
}

function previewMagnet({ infoHash, torrentId }: Pick<SearchRelease, 'infoHash' | 'torrentId'>): string {
  const file = torrentId ? `&xs=${encodeURIComponent(`https://example.com/download/${torrentId}.torrent`)}` : '';
  return `magnet:?xt=urn:btih:${infoHash}${file}`;
}

export const previewFilms = [
  { title: 'Example.Film.2020.2160p.HDR10', infoHash: 'c'.repeat(40) },
  { title: 'Example.Film.2020.1080p', infoHash: 'd'.repeat(40) },
  { title: 'Example.Film.2020.2160p.HDR10.HEVC', infoHash: '7'.repeat(40) },
  { title: 'Example.Film.2020.1080p.WEB-DL', infoHash: '8'.repeat(40) }
];

function filmSearch(query: string): SearchRelease[] {
  if (!/^Example Film(?: 2020)?(?: HDR)?$/i.test(query)) return [];
  const hdr = / HDR$/i.test(query);
  const films = previewFilms.filter(item => item.title.includes('HDR') === hdr);
  const counts = hdr ? (scenario('hdrPeers') === '0' ? [0, 0] : [5, 3]) : [42, 18];
  const multiple = scenario('loading') || scenario('ready') || scenario('hdrPeers') === 'offline';
  return films.slice(0, multiple ? 2 : 1).map((item, index) => ({
    ...item, magnet: previewMagnet(item), seeders: counts[index],
    trusted: true, remake: false, publishedAt: '2026-11-26T12:00:00Z'
  }));
}

function previewSearch(query: string): SearchRelease[] {
  if (catalogPreviewMode() === 'index-offline') throw new Error('Example Index is unavailable in this preview.');
  const term = normalizeTitle(query);
  return previewRows().filter(({ title }) => normalizeTitle(title).includes(term)).map((item) => ({
    ...item, magnet: previewMagnet(item), seeders: 42, trusted: true, remake: false, publishedAt: '2026-11-26T12:00:00Z'
  }));
}

function previewPage(magnet: string): string | null {
  const release = previewRows().find((item) => item.torrentId && previewMagnet(item) === magnet);
  return release ? `https://example.com/view/${release.torrentId}` : null;
}

export const releaseHandlers = {
  provider_search: ({ provider, query }) => {
    requireProvider(provider, 'search');
    if (provider === PREVIEW_FILMS.id) return filmSearch(query);
    return previewSearch(query);
  },
  provider_release_page: ({ magnet }) => previewPage(magnet),
  provider_open_release: ({ magnet }) => {
    const page = previewPage(magnet);
    if (!page) throw new Error('No configured source has a page for this release.');
    window.open(page, '_blank', 'noopener,noreferrer');
    return null;
  },
  provider_pack_episodes: ({ provider, torrentId, infoHash }) => {
    requireProvider(provider, 'torrentFile');
    if (!(torrentId === previewPackId && infoHash === previewPackHash)
      && !(torrentId === unavailablePackId && infoHash === unavailablePackHash)) throw new Error('Unknown preview torrent.');
    return Array.from({ length: 12 }, (_, i) => i + 1);
  }
} satisfies Partial<PreviewHandlers>;
