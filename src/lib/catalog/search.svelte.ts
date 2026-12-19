import { errorMessage } from '$lib/catalog/presentation';
import { loadProviderMappings, matchSubsPleaseSeason, searchArchive } from '$lib/catalog/matching';
import { additionalPackSearch, hasNyaaEpisodes } from '$lib/torrent/nyaa';
import { releaseSeries } from '$lib/torrent/providers';
import type { CatalogMedia, NyaaRelease, SubsPleaseIndexResponse } from '$lib/types';
import { validSearchQuery, type CatalogProvenance, type CatalogSearchResponse } from '$lib/catalog/providers';

export function createCatalogSearch(
  loadSearch: (query: string) => Promise<CatalogSearchResponse>,
  loadIndex: () => Promise<SubsPleaseIndexResponse>,
  loadNyaa?: (query: string) => Promise<NyaaRelease[]>
) {
  let query = $state('');
  let results = $state<CatalogMedia[]>([]);
  let provenance = $state<CatalogProvenance | undefined>();
  let cacheWarning = $state('');
  let providerIndex = $state<SubsPleaseIndexResponse | null>(null);
  let animeLoading = $state(false);
  let providerLoading = $state(false);
  let searchError = $state('');
  let providerError = $state('');
  let nyaaReleases = $state.raw<NyaaRelease[]>([]);
  let nyaaLoading = $state(false);
  let nyaaError = $state('');
  let generation = 0;
  let disposed = false;

  const verifiedResults = $derived.by(() => {
    const matches = matchSubsPleaseSeason(results, providerIndex?.shows ?? [], loadProviderMappings());
    return results.map((anime) => ({
      anime, match: matches.get(anime.id), nyaa: hasNyaaEpisodes(releaseSeries(anime), nyaaReleases)
    }));
  });
  const archiveResults = $derived(searchArchive(query, providerIndex?.shows ?? []));

  async function search(value: string): Promise<void> {
    if (disposed) return;
    const id = ++generation;
    query = value.trim();
    results = [];
    provenance = undefined;
    cacheWarning = '';
    searchError = '';
    providerError = '';
    nyaaReleases = [];
    nyaaLoading = false;
    nyaaError = '';
    providerIndex = null;
    animeLoading = false;
    providerLoading = false;
    if (!validSearchQuery(query)) {
      searchError = 'Enter between 2 and 160 characters.';
      return;
    }
    const term = query;
    const current = () => !disposed && id === generation;
    animeLoading = true;
    providerLoading = true;
    nyaaLoading = Boolean(loadNyaa);
    await Promise.all([
      Promise.resolve().then(() => loadSearch(term)).then(
        (value) => {
          if (!current()) return;
          results = value.results;
          provenance = value.provenance;
          cacheWarning = value.cacheWarning ?? '';
        },
        (reason: unknown) => { if (current()) searchError = errorMessage(reason); }
      ).finally(() => { if (current()) animeLoading = false; }),
      Promise.resolve().then(loadIndex).then(
        (value) => { if (current()) providerIndex = value; },
        (reason: unknown) => { if (current()) providerError = errorMessage(reason); }
      ).finally(() => { if (current()) providerLoading = false; }),
      loadNyaa && Promise.resolve().then(() => loadNyaa(term)).then(
        (value) => { if (current()) nyaaReleases = value; },
        (reason: unknown) => { if (current()) nyaaError = errorMessage(reason); }
      ).finally(() => { if (current()) nyaaLoading = false; })
    ]);
    if (!current() || !loadNyaa) return;
    const extra = additionalPackSearch(term, results.map(releaseSeries), nyaaReleases);
    if (!extra) return;
    nyaaLoading = true;
    try {
      for (const query of extra.queries) {
        const packs = await loadNyaa(query);
        if (!current()) return;
        if (hasNyaaEpisodes(extra.series, packs)) {
          nyaaReleases = [...nyaaReleases, ...packs];
          break;
        }
      }
    } catch (reason) {
      if (current()) nyaaError = errorMessage(reason);
    } finally {
      if (current()) nyaaLoading = false;
    }
  }

  function clear(): void {
    generation += 1;
    query = '';
    results = [];
    provenance = undefined;
    cacheWarning = '';
    searchError = '';
    providerError = '';
    nyaaReleases = [];
    nyaaLoading = false;
    nyaaError = '';
    providerIndex = null;
    animeLoading = false;
    providerLoading = false;
  }

  return {
    get query() { return query; },
    get results() { return results; },
    get provenance() { return provenance; },
    get cacheWarning() { return cacheWarning; },
    get verifiedResults() { return verifiedResults; },
    get archiveResults() { return archiveResults; },
    get providerIndex() { return providerIndex; },
    get animeLoading() { return animeLoading; },
    get providerLoading() { return providerLoading; },
    get searchError() { return searchError; },
    get providerError() { return providerError; },
    get nyaaLoading() { return nyaaLoading; },
    get nyaaError() { return nyaaError; },
    search,
    clear,
    dispose() { disposed = true; generation += 1; }
  };
}
