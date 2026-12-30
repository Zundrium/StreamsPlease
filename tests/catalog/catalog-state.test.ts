import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogSearch } from '$lib/catalog/search.svelte';
import { createSeasonCatalog } from '$lib/catalog/season.svelte';
import type { AniListSearchResult, AniListSeasonResponse, ArchiveIndex } from '$lib/catalog/types';
import type { ReleaseSource, SearchRelease } from '$lib/torrent/types';
import type { CatalogSearchResponse } from '$lib/catalog/providers';

const index: ArchiveIndex = { shows: [{ title: 'Black Torch', page: 'black-torch' }] };
const anime: AniListSearchResult = { id: 1, title: { romaji: 'Black Torch' } };

const release: SearchRelease = {
  title: 'Black Torch - 02 [1080p]',
  infoHash: 'a'.repeat(40),
  magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40),
  publishedAt: '',
  remake: false,
  trusted: true,
  seeders: 10
};

function releaseSource(load: ReleaseSource['load']) {
  return () => [{ id: 'index', label: 'Example Index', load }];
}

function searchWithDelayedReleases() {
  const old = Promise.withResolvers<SearchRelease[]>();
  const started: string[] = [];
  const search = createCatalogSearch(
    async () => { started.push('catalog'); return { results: [anime] }; },
    async () => { started.push('archive'); return index; },
    releaseSource(async (query) => {
      started.push('index');
      if (query === 'old') return old.promise;
      if (query === 'outage') throw new Error('Index unavailable');
      return [release];
    })
  );
  return { search, old, started };
}

test('catalog, archive and release requests run together without stale releases changing the next search', async () => {
  const { search, old, started } = searchWithDelayedReleases();
  const pending = search.search('old');
  await Promise.resolve();
  assert.deepEqual(started, ['catalog', 'archive', 'index']);
  assert.equal(search.releasesLoading, true);
  await search.search('latest');
  old.resolve([]);
  await pending;
  assert.deepEqual(search.verifiedResults[0].sources, ['index']);
});

test('a release index outage clears old releases while preserving the confirmed archive match', async () => {
  const { search } = searchWithDelayedReleases();
  await search.search('latest');
  await search.search('outage');
  assert.deepEqual(search.releaseFailures, [{ id: 'index', label: 'Example Index', message: 'Index unavailable' }]);
  assert.deepEqual(search.verifiedResults[0].sources, []);
  assert.equal(search.verifiedResults[0].match?.provider.page, 'black-torch');
  search.clear();
  assert.deepEqual(search.releaseFailures, []);
  assert.deepEqual(search.verifiedResults, []);
});

test('a replaced search cannot overwrite newer results or a cleared search', async () => {
  const old = Promise.withResolvers<CatalogSearchResponse>();
  const search = createCatalogSearch((query) => query === 'old' ? old.promise : Promise.resolve({ results: [anime] }), async () => index);
  const first = search.search('old');
  await search.search('new');
  assert.equal(search.verifiedResults[0].match?.provider.page, 'black-torch');
  search.clear();
  old.resolve({ results: [{ id: 2, title: { romaji: 'Old' } }], cacheWarning: 'Old warning' });
  await first;
  assert.equal(search.query, '');
  assert.deepEqual(search.results, []);
  assert.equal(search.cacheWarning, '');
  assert.equal(search.animeLoading, false);
});

test('AniList failure retains labeled archive results and provider failure does not erase anime results', async () => {
  const search = createCatalogSearch(async () => { throw new Error('HTTP 403'); }, async () => index);
  await search.search('Black Torch');
  assert.equal(search.searchError, 'HTTP 403');
  assert.deepEqual(search.archiveResults, index.shows);
  const withoutProvider = createCatalogSearch(async () => ({ results: [anime] }), async () => { throw new Error('Archive down'); });
  await withoutProvider.search('Black');
  assert.equal(withoutProvider.results.length, 1);
  assert.equal(withoutProvider.providerError, 'Archive down');
});

test('a slow archive check does not hold AniList results hostage', async () => {
  const pendingIndex = Promise.withResolvers<ArchiveIndex>();
  const search = createCatalogSearch(async () => ({ results: [anime] }), () => pendingIndex.promise);
  const request = search.search('Black');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(search.results.length, 1);
  assert.equal(search.animeLoading, false);
  assert.equal(search.providerLoading, true);
  pendingIndex.resolve(index);
  await request;
});

test('invalid and disposed searches invalidate pending work', async () => {
  const pending = Promise.withResolvers<CatalogSearchResponse>();
  const search = createCatalogSearch(() => pending.promise, async () => index);
  const request = search.search('Black');
  await search.search('x');
  assert.ok(search.searchError);
  search.dispose();
  pending.resolve({ results: [anime] });
  await request;
  assert.deepEqual(search.results, []);
});

test('detached search and clear callbacks cannot publish obsolete results', async () => {
  const request = Promise.withResolvers<CatalogSearchResponse>();
  const state = createCatalogSearch(() => request.promise, async () => index);
  const { search, clear, dispose } = state;
  const pending = search('Example');
  clear();
  request.resolve({ results: [anime] });
  await pending;
  assert.equal(state.query, '');
  assert.deepEqual(state.results, []);
  assert.equal(state.providerIndex, null);
  dispose();
});

function packSearch() {
  const calls: string[] = [];
  const page = Promise.withResolvers<SearchRelease[]>();
  const row = { ...release, title: 'Unrelated - 01 [1080p]' };
  const full = Array.from({ length: 75 }, () => row);
  const pack = { ...row, torrentId: '7', title: '[Group] Black Torch S01 [1080p]' };
  const search = createCatalogSearch(
    async () => ({ results: [{ ...anime, status: 'FINISHED', episodes: 12 }] }),
    async () => index,
    releaseSource(packLoader(calls, pack, full, page.promise))
  );
  return { calls, page, pack, search };
}

function packLoader(calls: string[], pack: SearchRelease, full: SearchRelease[], pending: Promise<SearchRelease[]>) {
  return async (query: string) => {
    calls.push(query);
    if (query === 'Black Torch S01') return [pack];
    if (query === 'Black Torch batch') return [];
    if (query === 'black torch batch') return pending;
    return full;
  };
}

test('search finds older packs behind a full feed and ignores stale supplementary pages', async () => {
  const { calls, page, pack, search } = packSearch();
  await search.search('Black Torch');
  assert.deepEqual(search.verifiedResults[0].sources, ['index']);
  assert.deepEqual(calls, ['Black Torch', 'Black Torch batch', 'Black Torch S01']);
  const pending = search.search('black torch');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.at(-1), 'black torch batch');
  await search.search('other');
  page.resolve([pack]);
  await pending;
  assert.deepEqual(search.verifiedResults[0].sources, []);
  assert.equal(search.releasesLoading, false);
  assert.equal(calls.at(-1), 'other');
});

type SeasonOptions = Parameters<typeof createSeasonCatalog>[0];

function createSeason(options: Partial<SeasonOptions> = {}) {
  return createSeasonCatalog({
    loadSeason: async () => ({ season: 'SUMMER', year: 2026, shows: [] }),
    loadIndex: async () => index,
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    timezone: 'UTC',
    initialSeason: { season: 'SUMMER', year: 2026 },
    ...options
  });
}

async function switchToFall() {
  const summer = Promise.withResolvers<AniListSeasonResponse>();
  const fall = Promise.withResolvers<AniListSeasonResponse>();
  const catalog = createSeason({
    loadSeason: (season) => season === 'SUMMER' ? summer.promise : fall.promise
  });
  const first = catalog.load();
  catalog.moveSeason(1);
  assert.equal(Boolean(catalog.catalog), false);
  fall.resolve({ season: 'FALL', year: 2026, shows: [{ ...anime, season: 'FALL', seasonYear: 2026 }] });
  await catalog.refreshSeason();
  return { catalog, summer, first };
}

test('season changes clear old candidates immediately and reject late responses', async () => {
  const { catalog, summer, first } = await switchToFall();
  summer.resolve({ season: 'SUMMER', year: 2026, shows: [] });
  await first;
  assert.equal(catalog.catalog?.season, 'FALL');
  assert.equal(catalog.seasonMatches.length, 1);
  catalog.moveSeason(-1);
  assert.equal(catalog.catalog, null);
  catalog.dispose();
  await Promise.resolve();
  assert.equal(catalog.catalog, null);
});

function scheduledSeason(status: () => string) {
  const friday = { ...index.shows[0], time: '17:00', image_url: 'poster.jpg' };
  return createSeason({
    loadSeason: async (season, year) => ({
      season, year, shows: [{ ...anime, season, seasonYear: year, status: status() }]
    }),
    loadSchedule: async () => ({ tz: 'UTC', schedule: { Friday: [friday] } })
  });
}

test('finished season matches keep provider artwork without advertising a weekly airing', async () => {
  let status = 'RELEASING';
  const catalog = scheduledSeason(() => status);
  await catalog.load();
  assert.equal(catalog.seasonMatches[0].day, 'Friday');
  status = 'FINISHED';
  await catalog.refreshSeason();
  assert.equal(catalog.seasonMatches[0].day, undefined);
  assert.equal(catalog.seasonMatches[0].schedule?.image_url, 'poster.jpg');
  catalog.dispose();
});

function seasonWithDelayedArchive() {
  const pending = Promise.withResolvers<ArchiveIndex>();
  const catalog = createSeason({
    loadSeason: async (season, year) => ({
      season, year, shows: [
        { ...anime, season, seasonYear: year },
        { id: 2, season, seasonYear: year, title: { romaji: 'Other Series' } },
        { id: 3, season, seasonYear: year, title: { romaji: 'Black Torch Special' } }
      ]
    }),
    loadIndex: () => pending.promise
  });
  return { pending, catalog };
}

test('season browsing includes all AniList titles before the archive arrives and only badges confirmed matches', async () => {
  const { pending, catalog } = seasonWithDelayedArchive();
  const loading = catalog.load();
  await catalog.refreshSeason();
  assert.equal(catalog.providerLoading, true);
  assert.deepEqual(catalog.seasonTitles.map(({ page }) => page), ['anilist-1', 'anilist-2', 'anilist-3']);
  pending.resolve(index);
  await loading;
  assert.deepEqual(catalog.seasonTitles.map(({ page }) => page), ['black-torch', 'anilist-2', 'anilist-3']);
  assert.deepEqual(catalog.seasonTitles.map(({ match }) => Boolean(match)), [true, false, false]);
  assert.equal(catalog.seasonMatches.length, 1);
  catalog.dispose();
});

function seasonWithOutage(failure: 'archive' | 'schedule') {
  let offline = true;
  const catalog = createSeason({
    loadSeason: async (season, year) => ({ season, year, shows: [{ ...anime, season, seasonYear: year }] }),
    loadIndex: async () => {
      if (offline && failure === 'archive') throw new Error('Archive down');
      return index;
    },
    loadSchedule: async () => {
      if (offline && failure === 'schedule') throw new Error('Schedule down');
      return { tz: 'UTC', schedule: {} };
    }
  });
  return { catalog, recover: () => { offline = false; } };
}

test('an archive outage leaves the season catalog browsable and a retry fills in the badges', async () => {
  const { catalog, recover } = seasonWithOutage('archive');
  await catalog.load();
  assert.equal(catalog.providerError, 'Archive down');
  assert.equal(catalog.seasonTitles[0].page, 'anilist-1');
  recover();
  await catalog.refreshProvider();
  assert.equal(catalog.seasonTitles[0].page, 'black-torch');
  catalog.dispose();
});

test('provider schedule failure is independent of catalog and can be retried', async () => {
  const { catalog, recover } = seasonWithOutage('schedule');
  await catalog.load();
  assert.equal(catalog.catalogError, '');
  assert.equal(catalog.scheduleError, 'Schedule down');
  recover();
  await catalog.refreshSchedule();
  assert.equal(catalog.scheduleError, '');
  catalog.dispose();
});

function pendingSeason() {
  const summer = Promise.withResolvers<AniListSeasonResponse>();
  const archive = Promise.withResolvers<ArchiveIndex>();
  let schedules = 0;
  const catalog = createSeason({
    loadSeason: () => summer.promise,
    loadIndex: () => archive.promise,
    loadSchedule: async () => {
      schedules++;
      return { tz: 'UTC', schedule: {} };
    }
  });
  return { catalog, summer, archive, scheduleCalls: () => schedules };
}

function startSharedRequests(catalog: ReturnType<typeof createSeason>) {
  const { refreshSeason, refreshProvider, refreshSchedule } = catalog;
  const pending = refreshSeason();
  const provider = refreshProvider();
  assert.equal(pending, refreshSeason());
  assert.equal(provider, refreshProvider());
  assert.equal(refreshSchedule(), refreshSchedule());
  return { pending, provider };
}

test('detached page callbacks share independent season, index, and schedule requests', async () => {
  const { catalog, summer, archive, scheduleCalls } = pendingSeason();
  const { refreshSeason, dispose } = catalog;
  const { pending, provider } = startSharedRequests(catalog);
  assert.equal(scheduleCalls(), 1);
  dispose();
  summer.resolve({ season: 'SUMMER', year: 2026, shows: [] });
  archive.reject(new Error('late'));
  assert.equal(await pending, null);
  assert.equal(await provider, null);
  assert.equal(await refreshSeason(), null);
  assert.equal(catalog.providerError, '');
  assert.equal(catalog.catalog, null);
});
