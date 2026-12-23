import { normalizeRelationNode } from '$lib/catalog/cache';
import { isRecord, validCatalogId } from '$lib/catalog/guards';
import { preferredTitle, seasonLabel } from '$lib/catalog/presentation';
import { mergeRecommendationDetails } from '$lib/discovery/recommendations';
import { librarySection } from '$lib/library';
import type { RatingIndex } from '$lib/ratings/model';
import { catalogPage } from '$lib/torrent/providers';
import type {
  AniListRelationNode, LibraryEntry, ListStatus, SeriesLinks, SubsPleaseScheduleShow, SubsPleaseShowResponse
} from '$lib/types';

const SERIES_BATCH_SIZE = 8;
const MAX_PARTS = 48;
const MAX_BATCHES = 24;
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });

export interface SeriesStart {
  current: AniListRelationNode;
  links: SeriesLinks;
}

export type LoadSeriesLinks = (ids: number[]) => Promise<SeriesLinks[]>;

export function validSeriesIds(ids: unknown): ids is number[] {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= SERIES_BATCH_SIZE
    && ids.every(validCatalogId) && new Set(ids).size === ids.length;
}

export function seriesLinks(id: number, edges: unknown): SeriesLinks | undefined {
  if (!validCatalogId(id) || !Array.isArray(edges) || edges.length > 100) return;
  const links: SeriesLinks = { id, edges: [] };
  for (const edge of edges) {
    if (!isRecord(edge) || (edge.relationType !== 'PREQUEL' && edge.relationType !== 'SEQUEL')) continue;
    const node = normalizeRelationNode(edge.node);
    if (node?.type !== 'ANIME' || node.id === id) continue;
    links.edges.push({ relationType: edge.relationType, node });
  }
  return links;
}

export function normalizeSeriesBatch(raw: unknown, ids: number[]) {
  if (!Array.isArray(raw) || raw.length > MAX_PARTS) throw new Error('Invalid series timeline.');
  const rows = new Map<number, SeriesLinks>();
  const allowed = new Set(ids);
  for (const item of raw) {
    if (!isRecord(item) || !validCatalogId(item.id) || !Array.isArray(item.edges)) {
      throw new Error('Invalid series timeline.');
    }
    const links = seriesLinks(item.id, item.edges);
    if (!links || links.edges.length !== item.edges.length || rows.has(links.id)) {
      throw new Error('Invalid series timeline.');
    }
    rows.set(links.id, links);
    if (ids.includes(links.id)) {
      for (const { node } of links.edges) allowed.add(node.id);
    }
  }
  if ([...rows.keys()].some((id) => !allowed.has(id))) throw new Error('Unexpected series timeline ID.');
  return rows;
}

export function seriesStart(details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow): SeriesStart | undefined {
  const id = details.metadata_id ?? show.anilist_id;
  if (!id || (show.anilist_id && id !== show.anilist_id)) return;
  const links = seriesLinks(id, details.relations?.edges);
  if (!links?.edges.length) return;
  const current = normalizeRelationNode({
    id, idMal: details.mal_id, type: 'ANIME', title: { userPreferred: details.title || show.title },
    coverImage: { large: details.image_url || show.image_url },
    format: details.format, season: details.season, seasonYear: details.year,
    startDate: details.start_date, status: details.status, episodes: details.episode_count
  });
  return current && { current, links };
}

export function seriesListing(part: AniListRelationNode, entry?: LibraryEntry) {
  const slug = entry?.anilistId === part.id ? entry.slug : catalogPage(part.id);
  const title = preferredTitle(part);
  const details = mergeRecommendationDetails({
    slug, title, image_url: '', synopsis: '', episode: {}, batch: {}
  }, part, 'AniList');
  const show: SubsPleaseScheduleShow = {
    page: slug, title, image_url: details.image_url, time: '', anilist_id: part.id
  };
  return { details, show };
}

function premiere(part: AniListRelationNode): number {
  const date = part.startDate;
  return (date?.year ?? part.seasonYear ?? 9999) * 10000 + (date?.month ?? 12) * 100 + (date?.day ?? 31);
}

function watchOrder(parts: Map<number, AniListRelationNode>, before: Map<number, Set<number>>) {
  const pending = [...parts.values()].sort((a, b) => premiere(a) - premiere(b) || a.id - b.id);
  const ordered: AniListRelationNode[] = [];
  const seen = new Set<number>();
  while (pending.length) {
    const next = pending.findIndex(({ id }) => [...(before.get(id) ?? [])].every((prior) => seen.has(prior)));
    const [part] = pending.splice(Math.max(0, next), 1);
    seen.add(part.id);
    ordered.push(part);
  }
  return ordered;
}

export async function expandSeries(
  start: SeriesStart,
  loadLinks: LoadSeriesLinks,
  update: (parts: AniListRelationNode[]) => void,
  signal: AbortSignal
): Promise<'complete' | 'partial' | 'limited' | 'cancelled'> {
  const parts = new Map([[start.current.id, start.current]]);
  const before = new Map<number, Set<number>>();
  const expanded = new Set<number>();
  let visible: AniListRelationNode[] = [];
  let limited = false;
  let partial = false;

  function add({ id, edges }: SeriesLinks) {
    expanded.add(id);
    for (const { relationType, node } of edges) {
      if (!parts.has(node.id)) {
        if (parts.size >= MAX_PARTS) {
          limited = true;
          continue;
        }
        parts.set(node.id, node);
      }
      const [earlier, later] = relationType === 'PREQUEL' ? [node.id, id] : [id, node.id];
      if (!before.has(later)) before.set(later, new Set());
      before.get(later)?.add(earlier);
    }
  }

  add(start.links);
  for (let batch = 0; !signal.aborted; batch++) {
    const ordered = watchOrder(parts, before);
    if (ordered.some((part, index) => part !== visible[index])) {
      visible = ordered;
      update(visible);
    }
    if (limited) return 'limited';
    const ids = [...parts.keys()].filter((id) => !expanded.has(id)).slice(0, SERIES_BATCH_SIZE);
    if (!ids.length) return partial ? 'partial' : 'complete';
    if (batch >= MAX_BATCHES) return 'limited';
    try {
      const rows = await loadLinks(ids);
      if (signal.aborted) break;
      for (const id of ids) {
        const row = rows.find((item) => item.id === id);
        if (row) add(row);
        else {
          expanded.add(id);
          partial = true;
        }
      }
    } catch {
      return signal.aborted ? 'cancelled' : 'partial';
    }
  }
  return 'cancelled';
}

export function seriesDate(part: AniListRelationNode): string {
  const year = part.startDate?.year ?? part.seasonYear;
  if (!year) return 'TBA';
  if (part.status === 'NOT_YET_RELEASED') {
    const month = part.startDate?.month;
    if (month) return `${monthFormat.format(Date.UTC(year, month - 1))} ${year}`;
    if (part.season) return `${seasonLabel(part.season)} ${year}`;
  }
  return String(year);
}

function watchStatus(part: AniListRelationNode, entry?: LibraryEntry, imported?: ListStatus) {
  if (part.status === 'NOT_YET_RELEASED') return 'Not started';
  if ((entry && librarySection(entry) === 'completed') || imported === 'Completed') return 'Completed';
  if (entry?.watchedEpisodes.length || entry?.resumePoint || imported === 'Watching') return 'Watching';
  return 'Not started';
}

export function seriesProgress(
  part: AniListRelationNode, entry: LibraryEntry | undefined, ratings: RatingIndex, currentSlug?: string
) {
  if (entry?.anilistId && entry.anilistId !== part.id) entry = undefined;
  const rating = ratings.find({ anilistId: part.id, malId: part.idMal ?? entry?.malId, slug: entry?.slug ?? currentSlug });
  const status = watchStatus(part, entry, entry?.following ? undefined : rating?.listStatus);
  return { status, score: rating?.score };
}
