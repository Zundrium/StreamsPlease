import { expandSeries, seriesStart, type LoadSeriesLinks, type SeriesStart } from '$lib/catalog/series';
import type { AniListRelationNode, SubsPleaseScheduleShow, SubsPleaseShowResponse } from '$lib/types';

export function createSeriesNavigation(loadLinks: LoadSeriesLinks) {
  let parts = $state.raw<AniListRelationNode[]>([]);
  let loadingIds = $state.raw<number[]>([]);
  let status = $state<'loading' | 'complete' | 'partial' | 'limited'>('loading');
  let origin: SeriesStart | undefined;
  let request: AbortController | undefined;

  function dispose() {
    request?.abort();
    if (request && status === 'loading') status = 'partial';
    loadingIds = [];
  }

  async function load(start: SeriesStart | undefined) {
    dispose();
    origin = start;
    status = 'loading';
    if (!start) {
      parts = [];
      return;
    }
    request = new AbortController();
    const { signal } = request;
    const result = await expandSeries(start, (ids) => {
      loadingIds = ids;
      return loadLinks(ids);
    }, (next) => parts = next, signal);
    if (signal.aborted || result === 'cancelled') return;
    loadingIds = [];
    status = result;
  }

  function select(details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow) {
    const id = details.metadata_id ?? show.anilist_id;
    const known = parts.find((part) => part.id === id);
    if (known && !details.relations?.edges && (!show.anilist_id || show.anilist_id === id)) return;
    const start = seriesStart(details, show);
    if (known && start && (status === 'complete' || status === 'loading')
      && start.links.edges.every(({ node }) => parts.some((part) => part.id === node.id))) {
      origin = start;
      if (status === 'complete') {
        parts = parts.map((part) => part === known
          ? { ...known, ...start.current, title: known.title, coverImage: known.coverImage ?? start.current.coverImage }
          : part);
      }
      return;
    }
    return load(start);
  }

  return {
    get parts() { return parts; },
    get status() { return status; },
    isLoading: (id: number) => loadingIds.includes(id),
    select,
    retry: () => load(origin),
    dispose
  };
}

export type SeriesNavigation = ReturnType<typeof createSeriesNavigation>;
