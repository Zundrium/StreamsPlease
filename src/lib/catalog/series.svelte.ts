import { expandSeries, seriesStart, type LoadSeriesLinks, type SeriesStart } from '$lib/catalog/series';
import type { AniListRelationNode, ScheduleShow, ShowDetails } from '$lib/catalog/types';

class Navigation {
  parts = $state.raw<AniListRelationNode[]>([]);
  status = $state<'loading' | 'complete' | 'partial' | 'limited'>('loading');
  private loadingIds = $state.raw<number[]>([]);
  private origin?: SeriesStart;
  private request?: AbortController;
  private readonly loadLinks: LoadSeriesLinks;

  constructor(loadLinks: LoadSeriesLinks) {
    this.loadLinks = loadLinks;
  }

  readonly dispose = (): void => {
    this.request?.abort();
    if (this.request && this.status === 'loading') this.status = 'partial';
    this.loadingIds = [];
  };

  private readonly loadBatch: LoadSeriesLinks = (ids) => {
    this.loadingIds = ids;
    return this.loadLinks(ids);
  };

  private async load(start: SeriesStart | undefined): Promise<void> {
    this.dispose();
    this.origin = start;
    this.status = 'loading';
    if (!start) {
      this.parts = [];
      return;
    }
    this.request = new AbortController();
    const { signal } = this.request;
    const result = await expandSeries(start, this.loadBatch, (parts) => this.parts = parts, signal);
    if (signal.aborted || result === 'cancelled') return;
    this.loadingIds = [];
    this.status = result;
  }

  private includesNeighbors(start: SeriesStart): boolean {
    return (this.status === 'complete' || this.status === 'loading')
      && start.links.edges.every(({ node }) => this.parts.some((part) => part.id === node.id));
  }

  private updateCurrent(known: AniListRelationNode, current: AniListRelationNode): void {
    this.parts = this.parts.map((part) => part === known
      ? { ...known, ...current, title: known.title, coverImage: known.coverImage ?? current.coverImage }
      : part);
  }

  readonly select = (details: ShowDetails, show: ScheduleShow) => {
    const id = details.metadata_id ?? show.anilist_id;
    const known = this.parts.find((part) => part.id === id);
    if (known && !details.relations?.edges && (!show.anilist_id || show.anilist_id === id)) return;
    const start = seriesStart(details, show);
    if (known && start && this.includesNeighbors(start)) {
      this.origin = start;
      if (this.status === 'complete') this.updateCurrent(known, start.current);
      return;
    }
    return this.load(start);
  };

  readonly isLoading = (id: number) => this.loadingIds.includes(id);
  readonly retry = () => this.load(this.origin);
}

export type SeriesNavigation = Readonly<Navigation>;

export function createSeriesNavigation(loadLinks: LoadSeriesLinks): SeriesNavigation {
  return new Navigation(loadLinks);
}
