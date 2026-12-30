import type { AniListStreamingEpisode, ShowDetails } from '$lib/catalog/types';

export interface EpisodeSupplement {
  title?: string;
  thumbnail?: string;
  site?: string;
}

export function episodeNumberKey(value: string | number): string {
  const normalized = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return normalized.toLocaleLowerCase();
  return String(Number(normalized));
}

function parseStreamingEpisode(episode: AniListStreamingEpisode): {
  key: string;
  title?: string;
} | undefined {
  const match = /^\s*(?:episode|ep\.?)[\s#]*(\d+(?:\.\d+)?)(?:\s*[-–—:]\s*(.+))?\s*$/i.exec(
    episode.title ?? ''
  );
  if (!match) return undefined;
  const title = match[2]?.trim();
  return {
    key: episodeNumberKey(match[1]),
    title: title || undefined
  };
}

function safeThumbnail(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function supplementScore(supplement: EpisodeSupplement): number {
  return Number(Boolean(supplement.title)) * 2 + Number(Boolean(supplement.thumbnail));
}

interface Candidate extends EpisodeSupplement {
  key: string;
}

function supplementCandidates(episode: AniListStreamingEpisode): Candidate[] {
  const parsed = parseStreamingEpisode(episode);
  if (!parsed) return [];
  return [{
    ...parsed,
    thumbnail: safeThumbnail(episode.thumbnail),
    site: episode.site?.trim() || undefined
  }];
}

function thumbnailEpisodes(candidates: Candidate[]): Map<string, Set<string>> {
  const episodes = new Map<string, Set<string>>();
  for (const { key, thumbnail } of candidates) {
    if (!thumbnail) continue;
    const keys = episodes.get(thumbnail) ?? new Set<string>();
    keys.add(key);
    episodes.set(thumbnail, keys);
  }
  return episodes;
}

export function buildEpisodeSupplements(
  show?: ShowDetails | null
): Map<string, EpisodeSupplement> {
  const candidates = (show?.streaming_episodes ?? []).flatMap(supplementCandidates);
  const episodes = thumbnailEpisodes(candidates);
  const supplements = new Map<string, EpisodeSupplement>();
  for (const { key, title, thumbnail, site } of candidates) {
    const unique = thumbnail && episodes.get(thumbnail)?.size === 1 ? thumbnail : undefined;
    const supplement = { title, thumbnail: unique, site };
    const existing = supplements.get(key);
    if (!existing || supplementScore(supplement) > supplementScore(existing)) supplements.set(key, supplement);
  }
  return supplements;
}
