import { normalizeRelationNode } from '$lib/catalog/normalize';
import { isRecord } from '$lib/shared/guards';
import { validCatalogId } from '$lib/catalog/guards';
import { preferredTitle, seasonLabel } from '$lib/catalog/presentation';
import { mergeRecommendationDetails } from '$lib/discovery/recommendations';
import { librarySection } from '$lib/library/selectors';
import type { RatingIndex } from '$lib/ratings/model';
import { catalogPage } from '$lib/torrent/providers';
import type {
  AniListRelationNode,
  SeriesLinks,
  ScheduleShow,
  ShowDetails
} from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';
import type { ListStatus } from '$lib/ratings/types';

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

function parseRow(item: unknown): SeriesLinks {
  if (!isRecord(item) || !validCatalogId(item.id) || !Array.isArray(item.edges)) {
    throw new Error('Invalid series timeline.');
  }
  const links = seriesLinks(item.id, item.edges);
  if (!links || links.edges.length !== item.edges.length) throw new Error('Invalid series timeline.');
  return links;
}

export function normalizeSeriesBatch(raw: unknown, ids: number[]) {
  if (!Array.isArray(raw) || raw.length > MAX_PARTS) throw new Error('Invalid series timeline.');
  const rows = new Map<number, SeriesLinks>();
  const allowed = new Set(ids);
  for (const item of raw) {
    const links = parseRow(item);
    if (rows.has(links.id)) throw new Error('Invalid series timeline.');
    rows.set(links.id, links);
    if (ids.includes(links.id)) {
      for (const { node } of links.edges) allowed.add(node.id);
    }
  }
  if ([...rows.keys()].some((id) => !allowed.has(id))) throw new Error('Unexpected series timeline ID.');
  return rows;
}

export function seriesStart(details: ShowDetails, show: ScheduleShow): SeriesStart | undefined {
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
  const show: ScheduleShow = {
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

type TimelineStatus = 'complete' | 'partial' | 'limited' | 'cancelled';
type UpdateTimeline = (parts: AniListRelationNode[]) => void;

class SeriesTimeline {
  private readonly parts = new Map<number, AniListRelationNode>();
  private readonly before = new Map<number, Set<number>>();
  private readonly expanded = new Set<number>();
  private visible: AniListRelationNode[] = [];
  private limited = false;
  private partial = false;

  constructor(start: SeriesStart) {
    this.parts.set(start.current.id, start.current);
    this.add(start.links);
  }

  private add({ id, edges }: SeriesLinks): void {
    this.expanded.add(id);
    for (const { relationType, node } of edges) {
      if (!this.include(node)) continue;
      const [earlier, later] = relationType === 'PREQUEL' ? [node.id, id] : [id, node.id];
      if (!this.before.has(later)) this.before.set(later, new Set());
      this.before.get(later)?.add(earlier);
    }
  }

  private include(node: AniListRelationNode): boolean {
    if (this.parts.has(node.id)) return true;
    if (this.parts.size >= MAX_PARTS) {
      this.limited = true;
      return false;
    }
    this.parts.set(node.id, node);
    return true;
  }

  private publish(update: UpdateTimeline): void {
    const ordered = watchOrder(this.parts, this.before);
    if (ordered.some((part, index) => part !== this.visible[index])) {
      this.visible = ordered;
      update(this.visible);
    }
  }

  private nextBatch(): number[] {
    return [...this.parts.keys()].filter((id) => !this.expanded.has(id)).slice(0, SERIES_BATCH_SIZE);
  }

  private async append(ids: number[], load: LoadSeriesLinks, signal: AbortSignal): Promise<boolean> {
    try {
      const rows = await load(ids);
      if (signal.aborted) return false;
      for (const id of ids) this.addRow(id, rows);
      return true;
    } catch {
      return false;
    }
  }

  private addRow(id: number, rows: SeriesLinks[]): void {
    const row = rows.find((item) => item.id === id);
    if (row) this.add(row);
    else {
      this.expanded.add(id);
      this.partial = true;
    }
  }

  async expand(load: LoadSeriesLinks, update: UpdateTimeline, signal: AbortSignal): Promise<TimelineStatus> {
    for (let batch = 0; !signal.aborted; batch++) {
      this.publish(update);
      if (this.limited) return 'limited';
      const ids = this.nextBatch();
      if (!ids.length) return this.partial ? 'partial' : 'complete';
      if (batch >= MAX_BATCHES) return 'limited';
      if (!await this.append(ids, load, signal)) return signal.aborted ? 'cancelled' : 'partial';
    }
    return 'cancelled';
  }
}

export async function expandSeries(
  start: SeriesStart,
  loadLinks: LoadSeriesLinks,
  update: UpdateTimeline,
  signal: AbortSignal
): Promise<TimelineStatus> {
  return new SeriesTimeline(start).expand(loadLinks, update, signal);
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
