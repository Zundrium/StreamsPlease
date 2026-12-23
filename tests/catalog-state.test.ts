import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogSearch } from '../src/lib/catalog/search.svelte.ts';
import { createSeasonCatalog } from '../src/lib/catalog/season.svelte.ts';
import type { AniListSearchResult, AniListSeasonResponse, NyaaRelease, SubsPleaseIndexResponse } from '../src/lib/types.ts';
import type { CatalogSearchResponse } from '../src/lib/catalog/providers.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const index: SubsPleaseIndexResponse = { shows: [{ title: 'Black Torch', page: 'black-torch' }] };
const anime: AniListSearchResult = { id: 1, title: { romaji: 'Black Torch' } };

test('catalog, archive and Nyaa requests run together without stale releases changing the next search', async () => {
  const old = deferred<NyaaRelease[]>();
  const started: string[] = [];
  const search = createCatalogSearch(
    async () => { started.push('catalog'); return { results: [anime] }; },
    async () => { started.push('archive'); return index; },
    async (query) => {
      started.push('nyaa');
      if (query === 'old') return old.promise;
      if (query === 'outage') throw new Error('Nyaa unavailable');
      return [{ title: 'Black Torch - 02 [1080p]', infoHash: 'a'.repeat(40),
        publishedAt: '', remake: false, trusted: true, seeders: 10 }];
    }
  );
  const pending = search.search('old');
  await Promise.resolve();
  assert.deepEqual(started, ['catalog', 'archive', 'nyaa']);
  assert.equal(search.nyaaLoading, true);
  await search.search('latest');
  old.resolve([]);
  await pending;
  assert.equal(search.verifiedResults[0].nyaa, true);
  await search.search('outage');
  assert.equal(search.nyaaError, 'Nyaa unavailable');
  assert.equal(search.verifiedResults[0].nyaa, false);
  assert.equal(search.verifiedResults[0].match?.provider.page, 'black-torch');
  search.clear();
  assert.equal(search.nyaaError, '');
  assert.deepEqual(search.verifiedResults, []);
});

function createSeason(loadSeason: (season: string, year: number) => Promise<AniListSeasonResponse>) {
  return createSeasonCatalog({
    loadSeason,
    loadIndex: async () => index,
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    timezone: 'UTC',
    initialSeason: { season: 'SUMMER', year: 2026 }
  });
}

test('a replaced search cannot overwrite newer results or a cleared search', async () => {
  const old = deferred<CatalogSearchResponse>();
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
  const withoutProvider = createCatalogSearch(async () => ({ results: [anime] }), async () => { throw new Error('SubsPlease down'); });
  await withoutProvider.search('Black');
  assert.equal(withoutProvider.results.length, 1);
  assert.equal(withoutProvider.providerError, 'SubsPlease down');
});

test('a slow archive check does not hold AniList results hostage', async () => {
  const pendingIndex = deferred<SubsPleaseIndexResponse>();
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
  const pending = deferred<CatalogSearchResponse>();
  const search = createCatalogSearch(() => pending.promise, async () => index);
  const request = search.search('Black');
  await search.search('x');
  assert.ok(search.searchError);
  search.dispose();
  pending.resolve({ results: [anime] });
  await request;
  assert.deepEqual(search.results, []);
});

test('season changes clear old candidates immediately and reject late responses', async () => {
  const summer = deferred<AniListSeasonResponse>();
  const fall = deferred<AniListSeasonResponse>();
  const catalog = createSeason((season) => season === 'SUMMER' ? summer.promise : fall.promise);
  const first = catalog.load();
  catalog.moveSeason(1);
  assert.equal(Boolean(catalog.catalog), false);
  fall.resolve({ season: 'FALL', year: 2026, shows: [{ ...anime, season: 'FALL', seasonYear: 2026 }] });
  await catalog.refreshSeason();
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

test('finished season matches keep provider artwork without advertising a weekly airing', async () => {
  let status = 'RELEASING';
  const catalog = createSeasonCatalog({
    loadSeason: async (season, year) => ({
      season, year, shows: [{ ...anime, season, seasonYear: year, status }]
    }),
    loadIndex: async () => index,
    loadSchedule: async () => ({
      tz: 'UTC', schedule: { Friday: [{ ...index.shows[0], time: '17:00', image_url: 'poster.jpg' }] }
    }),
    timezone: 'UTC'
  });
  await catalog.load();
  assert.equal(catalog.seasonMatches[0].day, 'Friday');
  status = 'FINISHED';
  await catalog.refreshSeason();
  assert.equal(catalog.seasonMatches[0].day, undefined);
  assert.equal(catalog.seasonMatches[0].schedule?.image_url, 'poster.jpg');
  catalog.dispose();
});

test('season browsing includes all AniList titles before the archive arrives and only badges confirmed matches', async () => {
  const pending = deferred<SubsPleaseIndexResponse>();
  const catalog = createSeasonCatalog({
    loadSeason: async (season, year) => ({
      season, year, shows: [
        { ...anime, season, seasonYear: year },
        { id: 2, season, seasonYear: year, title: { romaji: 'Other Series' } },
        { id: 3, season, seasonYear: year, title: { romaji: 'Black Torch Special' } }
      ]
    }),
    loadIndex: () => pending.promise,
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    timezone: 'UTC'
  });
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

test('an archive outage leaves the season catalog browsable and a retry fills in the badges', async () => {
  let offline = true;
  const catalog = createSeasonCatalog({
    loadSeason: async (season, year) => ({ season, year, shows: [{ ...anime, season, seasonYear: year }] }),
    loadIndex: async () => {
      if (offline) throw new Error('Archive down');
      return index;
    },
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    timezone: 'UTC'
  });
  await catalog.load();
  assert.equal(catalog.providerError, 'Archive down');
  assert.equal(catalog.seasonTitles[0].page, 'anilist-1');
  offline = false;
  await catalog.refreshProvider();
  assert.equal(catalog.seasonTitles[0].page, 'black-torch');
  catalog.dispose();
});

test('provider schedule failure is independent of catalog and can be retried', async () => {
  let fail = true;
  const catalog = createSeasonCatalog({
    loadSeason: async () => ({ season: 'SUMMER', year: 2026, shows: [] }),
    loadIndex: async () => index,
    loadSchedule: async () => {
      if (fail) throw new Error('Schedule down');
      return { tz: 'UTC', schedule: {} };
    },
    timezone: 'UTC',
    initialSeason: { season: 'SUMMER', year: 2026 }
  });
  await catalog.load();
  assert.equal(catalog.catalogError, '');
  assert.equal(catalog.scheduleError, 'Schedule down');
  fail = false;
  await catalog.refreshSchedule();
  assert.equal(catalog.scheduleError, '');
  catalog.dispose();
});

test('search finds older packs behind a full feed and ignores stale supplementary pages', async () => {
  const calls: string[] = [];
  const page = deferred<NyaaRelease[]>();
  const row = { title: 'Unrelated - 01 [1080p]', infoHash: 'a'.repeat(40),
    publishedAt: '', remake: false, trusted: true, seeders: 10 };
  const full = Array.from({ length: 75 }, () => row);
  const pack = { ...row, torrentId: 7, title: '[Group] Black Torch S01 [1080p]' };
  const search = createCatalogSearch(
    async () => ({ results: [{ ...anime, status: 'FINISHED', episodes: 12 }] }),
    async () => index,
    async (query) => {
      calls.push(query);
      if (query === 'Black Torch S01') return [pack];
      if (query === 'Black Torch batch') return [];
      if (query === 'black torch batch') return page.promise;
      return full;
    }
  );
  await search.search('Black Torch');
  assert.equal(search.verifiedResults[0].nyaa, true);
  assert.deepEqual(calls, ['Black Torch', 'Black Torch batch', 'Black Torch S01']);
  const pending = search.search('black torch');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.at(-1), 'black torch batch');
  await search.search('other');
  page.resolve([pack]);
  await pending;
  assert.equal(search.verifiedResults[0].nyaa, false);
  assert.equal(search.nyaaLoading, false);
  assert.equal(calls.at(-1), 'other');
});
