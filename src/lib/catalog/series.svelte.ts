import { expandSeries, seriesStart, type LoadSeriesLinks, type SeriesStart } from '$lib/catalog/series';
import type { AniListRelationNode, SubsPleaseScheduleShow, SubsPleaseShowResponse } from '$lib/types';

export function createSeriesNavigation(loadLinks: LoadSeriesLinks) {
  let parts = $state.raw<AniListRelationNode[]>([]);
  let status = $state<'loading' | 'complete' | 'partial' | 'limited'>('loading');
  let origin: SeriesStart | undefined;
  let request: AbortController | undefined;

  async function load(start: SeriesStart | undefined) {
    request?.abort();
    origin = start;
    status = 'loading';
    if (!start) {
      parts = [];
      return;
    }
    request = new AbortController();
    const { signal } = request;
    const result = await expandSeries(start, loadLinks, (next) => parts = next, signal);
    if (!signal.aborted && result !== 'cancelled') status = result;
  }

  function select(details: SubsPleaseShowResponse, show: SubsPleaseScheduleShow) {
    const id = details.metadata_id ?? show.anilist_id;
    const known = parts.find((part) => part.id === id);
    if (known && !details.relations?.edges && (!show.anilist_id || show.anilist_id === id)) return;
    const start = seriesStart(details, show);
    if (known && start && (status === 'complete' || (status === 'loading' && !request?.signal.aborted))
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
    select,
    retry: () => load(origin),
    dispose: () => request?.abort()
  };
}

export type SeriesNavigation = ReturnType<typeof createSeriesNavigation>;
