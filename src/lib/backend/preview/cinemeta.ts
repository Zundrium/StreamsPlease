import type { CatalogMedia } from '$lib/catalog/types';

const API = 'https://v3-cinemeta.strem.io/';
const PAGE = 50;
const SEARCH_LIMIT = 25;

interface Video {
  season: number;
  episode?: number;
  number?: number;
  released?: string;
}

interface Meta {
  id: string;
  type: 'movie' | 'series';
  name: string;
  description?: string;
  poster?: string;
  background?: string;
  genres?: string[];
  imdbRating?: string;
  runtime?: string;
  released?: string;
  releaseInfo?: string;
  trailerStreams?: { ytId: string }[];
  videos?: Video[];
}

async function read<T>(path: string): Promise<T> {
  const response = await fetch(API + path, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Cinemeta returned HTTP ${response.status}.`);
  return await response.json() as T;
}

function decode(text: string): string {
  return new DOMParser().parseFromString(text, 'text/html').documentElement.textContent ?? text;
}

function year(meta: Meta): number | undefined {
  return Number.parseInt(meta.releaseInfo ?? meta.released ?? '', 10) || undefined;
}

function status(times: number[]): string | undefined {
  if (!times.length) return;
  const aired = times.filter((time) => time <= Date.now()).length;
  return aired === times.length ? 'FINISHED' : aired ? 'RELEASING' : 'NOT_YET_RELEASED';
}

function times(dates: (string | undefined)[]): number[] {
  return dates.map((date) => Date.parse(date ?? '')).filter(Number.isFinite);
}

function artwork({ poster, background, trailerStreams }: Meta): Partial<CatalogMedia> {
  const trailer = trailerStreams?.[0]?.ytId;
  return {
    coverImage: poster ? { extraLarge: poster.replace('/poster/small/', '/poster/medium/'), large: poster } : undefined,
    bannerImage: background,
    trailer: trailer ? { id: trailer, site: 'youtube' } : undefined
  };
}

function media(meta: Meta): CatalogMedia {
  const name = decode(meta.name);
  const film = meta.type === 'movie';
  return {
    ...artwork(meta), id: Number(meta.id.slice(2)), page: `imdb-${meta.id}`,
    title: { english: name, romaji: film && year(meta) ? `${name} ${year(meta)}` : name },
    description: meta.description && decode(meta.description), genres: meta.genres,
    format: film ? 'MOVIE' : 'TV', episodes: film ? 1 : undefined, seasonYear: year(meta),
    status: film ? status(times([meta.released])) : undefined,
    duration: Number.parseInt(meta.runtime ?? '', 10) || undefined,
    averageScore: Math.round(Number(meta.imdbRating) * 10) || undefined,
    siteUrl: `https://www.imdb.com/title/${meta.id}/`
  };
}

function season(meta: Meta, number: number, single: boolean): CatalogMedia {
  const videos = (meta.videos ?? []).filter((video) => video.season === number);
  const name = decode(meta.name);
  return {
    ...media(meta), page: `imdb-${meta.id}-s${number}`,
    title: { english: single ? name : `${name} Season ${number}`, romaji: `${name} S${String(number).padStart(2, '0')}` },
    synonyms: number === 1 ? [name] : [], seasonYear: number === 1 ? year(meta) : undefined,
    episodes: Math.max(0, ...videos.map((video) => video.episode ?? video.number ?? 0)) || undefined,
    status: status(times(videos.map(({ released }) => released)))
  };
}

export async function livePopular(request: { series: boolean; genre?: string; skip: number }): Promise<CatalogMedia[]> {
  const filters = [request.genre && `genre=${request.genre}`, request.skip && `skip=${request.skip}`].filter(Boolean).join('&');
  const kind = request.series ? 'series' : 'movie';
  const { metas } = await read<{ metas: Meta[] }>(`catalog/${kind}/top${filters && `/${filters}`}.json`);
  return metas.slice(0, PAGE).map(media);
}

export async function liveSearch(query: string): Promise<CatalogMedia[]> {
  const path = `top/search=${encodeURIComponent(query.trim())}.json`;
  const [movies, series] = await Promise.all(['movie', 'series'].map(async (kind) => {
    const { metas } = await read<{ metas: Meta[] }>(`catalog/${kind}/${path}`);
    return metas.slice(0, SEARCH_LIMIT).map(media);
  }));
  return Array.from({ length: SEARCH_LIMIT }, (_, index) => [movies[index], series[index]]).flat().filter(Boolean);
}

export async function liveTitles(id: string, series: boolean): Promise<CatalogMedia[]> {
  const { meta } = await read<{ meta?: Meta }>(`meta/${series ? 'series' : 'movie'}/${id}.json`);
  if (!meta) throw new Error('This title could not be found on Cinemeta.');
  if (!series) return [media(meta)];
  const numbers = [...new Set((meta.videos ?? []).map((video) => video.season).filter((number) => number > 0))];
  const seasons = numbers.length ? numbers.sort((a, b) => a - b) : [1];
  return seasons.map((number) => season(meta, number, seasons.length === 1));
}
