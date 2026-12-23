import assert from 'node:assert/strict';
import test from 'node:test';
import { callPreviewBackend } from '../src/lib/backend/preview.ts';
import { createCatalogClient } from '../src/lib/catalog/client.ts';
import { normalizeSearchResponse } from '../src/lib/catalog/cache.ts';
import {
  expandSeries, seriesDate, seriesLinks, seriesListing, seriesProgress, seriesStart, type SeriesStart
} from '../src/lib/catalog/series.ts';
import { createSeriesNavigation } from '../src/lib/catalog/series.svelte.ts';
import { RatingIndex } from '../src/lib/ratings/model.ts';
import { catalogPage, createTorrentProviders } from '../src/lib/torrent/providers.ts';
import type {
  AniListRelationNode, LibraryEntry, SeriesLinks, SubsPleaseShowResponse
} from '../src/lib/types.ts';

function part(id: number, fields: Partial<AniListRelationNode> = {}): AniListRelationNode {
  return { id, title: { english: 'Part ' + id }, type: 'ANIME', ...fields };
}

function sequence(id: number, previous?: number, next?: number): SeriesLinks {
  const edges: SeriesLinks['edges'] = [];
  if (previous) edges.push({ relationType: 'PREQUEL', node: part(previous) });
  if (next) edges.push({ relationType: 'SEQUEL', node: part(next) });
  return { id, edges };
}

const show = { page: 'second', title: 'Second', image_url: '', time: '', anilist_id: 2 };
const details: SubsPleaseShowResponse = {
  title: 'Second', slug: 'second', image_url: '', synopsis: '', episode: {}, batch: {},
  year: 2018, metadata_id: 2
};
const start: SeriesStart = { current: part(2), links: sequence(2, 1, 3) };

test('only a distinct anime prequel or sequel enables the timeline button', () => {
  assert.equal(seriesStart(details, show), undefined);
  const edges = [
    { relationType: 'SIDE_STORY', node: part(3) },
    { relationType: 'PREQUEL', node: part(3, { type: 'MANGA' }) },
    { relationType: 'PARENT', node: part(1) },
    { relationType: 'SEQUEL', node: part(2) },
    { relationType: 'SEQUEL', node: part(2_147_483_648) }
  ];
  assert.equal(seriesStart({ ...details, relations: { edges } }, show), undefined);
  for (const relationType of ['PREQUEL', 'SEQUEL']) {
    const node = part(3, { format: 'MOVIE', idMal: 73, startDate: { year: 2027, month: 1 } });
    const relations = { edges: [...edges, { relationType, node }] };
    const result = seriesStart({ ...details, relations }, show);
    assert.deepEqual(result?.links.edges, [{ relationType, node }]);
    assert.equal(result?.current.seasonYear, 2018);
    assert.equal(seriesStart({ ...details, relations }, { ...show, anilist_id: 1 }), undefined);
    assert.equal(seriesStart({ ...details, metadata_id: undefined, relations }, show)?.current.id, 2);
  }
  assert.deepEqual(seriesLinks(2, [null, {}, { relationType: 'SEQUEL', node: { id: 1 } }])?.edges, []);
  assert.equal(seriesLinks(2, 'invalid'), undefined);
});

test('AniList dates and MAL IDs survive normalization without inventing a premiere month', () => {
  const next = part(3, { idMal: 31, status: 'NOT_YET_RELEASED', startDate: { year: 2027, month: 1 } });
  const relations = { edges: [{ relationType: 'SEQUEL', node: next }] };
  const saved = normalizeSearchResponse([{ ...part(2), relations }])?.[0].relations?.edges?.[0].node;
  assert.deepEqual(saved, next);
  assert.equal(seriesDate(next), 'January 2027');
  assert.equal(seriesDate({ ...next, startDate: { year: 2027 }, season: 'WINTER' }), 'Winter 2027');
  assert.equal(seriesDate({ ...next, startDate: undefined, seasonYear: 2027 }), '2027');
  assert.equal(seriesDate({ ...next, startDate: undefined }), 'TBA');
  assert.equal(seriesDate({ ...next, status: 'FINISHED' }), '2027');
});

test('walks both directions from the middle, respecting links over release dates and deduplicating cycles', async () => {
  const first = part(1, { seasonYear: 2024 });
  const current = part(2, { seasonYear: 2018 });
  const links = sequence(2, undefined, 3);
  links.edges.push({ relationType: 'PREQUEL', node: first }, { relationType: 'PREQUEL', node: first });
  const batches: number[][] = [];
  const updates: number[][] = [];
  const result = await expandSeries({ current, links }, async (ids) => {
    batches.push(ids);
    return ids.map((id) => sequence(id, id - 1, id < 5 ? id + 1 : undefined));
  }, (parts) => updates.push(parts.map((part) => part.id)), new AbortController().signal);
  assert.equal(result, 'complete');
  assert.deepEqual(updates, [[1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 5]]);
  assert.deepEqual(batches.flat().sort(), [1, 3, 4, 5]);
});

test('parallel sequels have stable date order and a shared successor appears only once', async () => {
  const links: SeriesLinks = { id: 2, edges: [
    { relationType: 'SEQUEL', node: part(5) },
    { relationType: 'SEQUEL', node: part(3, { startDate: { year: 2020, month: 7 } }) },
    { relationType: 'SEQUEL', node: part(4, { startDate: { year: 2020, month: 1 } }) }
  ] };
  let order: number[] = [];
  await expandSeries({ ...start, links }, async (ids) =>
    ids.map((id) => sequence(id, 2, id === 6 ? undefined : 6)),
    (parts) => order = parts.map((part) => part.id), new AbortController().signal);
  assert.deepEqual(order, [2, 4, 3, 5, 6]);
});

test('a cycle of contradictory sequels terminates with each title shown once', async () => {
  const links = sequence(2, 1, 3);
  let order: number[] = [];
  const result = await expandSeries({ ...start, links }, async () => [sequence(1, 3, 2), sequence(3, 2, 1)],
    (parts) => order = parts.map((part) => part.id), new AbortController().signal);
  assert.equal(result, 'complete');
  assert.deepEqual(order, [1, 2, 3]);
});

test('a single sequel and a single prequel give the same two-title timeline', async () => {
  for (const root of [sequence(1, undefined, 2), sequence(2, 1)]) {
    const navigation = createSeriesNavigation(async (ids) =>
      ids.map((id) => id === 1 ? sequence(1, undefined, 2) : sequence(2, 1)));
    await navigation.select({ ...details, metadata_id: root.id, relations: root }, { ...show, anilist_id: root.id });
    assert.equal(navigation.status, 'complete');
    assert.deepEqual(navigation.parts.map((part) => part.id), [1, 2]);
  }
});

test('outages preserve known titles, cancellation stops late expansion and unbounded graphs are capped', async () => {
  const updates: number[][] = [];
  const update = (parts: AniListRelationNode[]) => updates.push(parts.map((part) => part.id));
  const controller = new AbortController();
  const unavailable = await expandSeries(start, async () => { throw new Error('offline'); }, update, controller.signal);
  assert.equal(unavailable, 'partial');
  assert.deepEqual(updates, [[1, 2, 3]]);
  const cancelled = await expandSeries(start, async () => {
    controller.abort();
    return [sequence(3, 2, 4)];
  }, update, controller.signal);
  assert.equal(cancelled, 'cancelled');
  assert.deepEqual(updates.at(-1), [1, 2, 3]);
  const limited = await expandSeries(start, async (ids) => ids.map((id) => sequence(id, undefined, id + 3)),
    update, new AbortController().signal);
  assert.equal(limited, 'limited');
  assert.ok(updates.at(-1)!.length <= 48);
});

test('omitted neighbors and a truncated last batch cannot be mistaken for a full timeline', async () => {
  const signal = new AbortController().signal;
  assert.equal(await expandSeries(start, async () => [sequence(1)], () => {}, signal), 'partial');
  const links = sequence(1);
  for (let id = 2; id <= 48; id++) links.edges.push({ relationType: 'SEQUEL', node: part(id) });
  const limit = await expandSeries({ current: part(1), links },
    async (ids) => ids.map((id) => sequence(id, 1, id === 48 ? 49 : undefined)), () => {}, signal);
  assert.equal(limit, 'limited');
});

test('series progress uses personal completion and scores independently of release status', () => {
  const finished = part(2, { status: 'FINISHED', idMal: 4 });
  const entry: LibraryEntry = {
    anilistId: 2, slug: 'second', title: 'Second', following: true, imageUrl: '', status: 'FINISHED',
    availableEpisodes: ['01', '02'], watchedEpisodes: ['01'], episodeCount: 2, addedAt: '', updatedAt: ''
  };
  const ratings = new RatingIndex([
    { title: 'Second', anilistId: 2, score: 9 },
    { title: 'Third', malId: 7, listStatus: 'Completed', score: 8 },
    { title: 'Fourth', slug: 'fourth', score: 6 }
  ]);
  assert.deepEqual(seriesProgress(finished, undefined, ratings), { status: 'Not started', score: 9 });
  assert.equal(seriesProgress(finished, entry, ratings).status, 'Watching');
  const all = { ...entry, watchedEpisodes: ['01', '02'] };
  assert.deepEqual(seriesProgress(finished, all, ratings), { status: 'Completed', score: 9 });
  assert.deepEqual(seriesProgress(part(9), all, ratings), { status: 'Not started', score: undefined });
  assert.equal(seriesProgress(part(2), { ...all, status: 'RELEASING', episodeCount: 4 }, ratings).status, 'Watching');
  assert.deepEqual(seriesProgress(part(3, { idMal: 7 }), undefined, ratings), { status: 'Completed', score: 8 });
  assert.equal(seriesProgress(part(4), undefined, ratings, 'fourth').score, 6);
  assert.deepEqual(seriesProgress(part(4, { status: 'NOT_YET_RELEASED' }), undefined, ratings),
    { status: 'Not started', score: undefined });
});

test('marking a related title keeps only its own provider identity and never invents releases', () => {
  const third = part(3, { status: 'FINISHED', episodes: 12, idMal: 7 });
  const { details, show } = seriesListing(third);
  assert.equal(details.slug, catalogPage(3));
  assert.equal(details.metadata_id, 3);
  assert.equal(details.mal_id, 7);
  assert.equal(details.episode_count, 12);
  assert.equal(show.anilist_id, 3);
  assert.deepEqual(details.episode, {});
  const entry: LibraryEntry = {
    anilistId: 3, slug: 'existing', title: 'Third', following: true, imageUrl: '', status: 'FINISHED',
    availableEpisodes: ['01'], watchedEpisodes: [], episodeCount: 12, addedAt: '', updatedAt: ''
  };
  assert.equal(seriesListing(third, entry).show.page, 'existing');
  assert.equal(seriesListing(part(2), entry).show.page, catalogPage(2));
});

test('series requests validate identities, share in-flight batches and reuse neighboring links until expiry', async () => {
  let now = 1;
  let calls = 0;
  const client = createCatalogClient(async <T>(name: string, args?: unknown): Promise<T> => {
    assert.equal(name, 'catalog_series_links');
    calls++;
    if (calls === 1) return [sequence(9)] as T;
    if (calls === 2) {
      assert.deepEqual(args, { ids: [1, 3] });
      return [sequence(2, 1, 3), sequence(1, undefined, 2), sequence(3, 2)] as T;
    }
    return [sequence(2, 1, 3)] as T;
  }, { now: () => now });
  for (const ids of [[], [0], [1, 1], [1.5], [2_147_483_648], Array.from({ length: 9 }, (_, i) => i + 1)]) {
    await assert.rejects(client.loadSeriesLinks(ids), /Invalid series/);
  }
  assert.equal(calls, 0);
  await assert.rejects(client.loadSeriesLinks([1]), /Unexpected/);
  const [first, second] = await Promise.all([client.loadSeriesLinks([3, 1]), client.loadSeriesLinks([1, 3])]);
  assert.deepEqual(first.map((row) => row.id), [3, 1]);
  assert.deepEqual(second.map((row) => row.id), [1, 3]);
  assert.deepEqual(await client.loadSeriesLinks([2]), [sequence(2, 1, 3)]);
  assert.equal(calls, 2);
  now += 300_001;
  await client.loadSeriesLinks([2]);
  assert.equal(calls, 3);
});

test('requested links survive cache eviction and an omitted refresh does not resurrect expired links', async () => {
  let now = 1;
  const responses = [
    [sequence(1, undefined, 2), sequence(2, 1)],
    [],
    [{ id: 2, edges: [{ relationType: 'SEQUEL', node: part(-1) }] }],
    [sequence(2), sequence(2)]
  ];
  const client = createCatalogClient(async <T>(): Promise<T> => responses.shift() as T,
    { maxEntries: 1, now: () => now });
  assert.deepEqual((await client.loadSeriesLinks([1, 2])).map((row) => row.id), [1, 2]);
  now += 300_001;
  assert.deepEqual(await client.loadSeriesLinks([2]), []);
  await assert.rejects(client.loadSeriesLinks([2]), /Invalid series/);
  await assert.rejects(client.loadSeriesLinks([2]), /Invalid series/);
});

test('only installments in the current request show a loading placeholder', async () => {
  const first = Promise.withResolvers<SeriesLinks[]>();
  const next = Promise.withResolvers<SeriesLinks[]>();
  const secondRequest = Promise.withResolvers<void>();
  const navigation = createSeriesNavigation((ids) => {
    if (ids.includes(1)) return first.promise;
    secondRequest.resolve();
    return next.promise;
  });
  const pending = () => navigation.parts.filter((part) => navigation.isLoading(part.id)).map((part) => part.id);
  const loading = navigation.select({ ...details, relations: start.links }, show);
  assert.deepEqual(pending(), [1, 3]);
  first.resolve([sequence(1, undefined, 2), sequence(3, 2, 4)]);
  await secondRequest.promise;
  assert.deepEqual(pending(), [4]);
  next.resolve([sequence(4, 3)]);
  await loading;
  assert.equal(navigation.status, 'complete');
  assert.deepEqual(pending(), []);
  await navigation.select({ ...details, relations: start.links }, show);
  assert.deepEqual(pending(), []);
});

test('switching installments reuses the order and fills in release details, even after a partial response', async () => {
  let calls = 0;
  const navigation = createSeriesNavigation(async () => {
    if (++calls === 1) throw new Error('offline');
    return [sequence(1, undefined, 2), sequence(3, 2)];
  });
  await navigation.select({ ...details, relations: start.links }, show);
  assert.equal(navigation.status, 'partial');
  assert.deepEqual(navigation.parts.map((part) => part.id), [1, 2, 3]);
  assert.equal(navigation.isLoading(1), false);
  const retry = navigation.retry();
  assert.equal(navigation.isLoading(1), true);
  await retry;
  assert.equal(navigation.isLoading(1), false);
  assert.equal(navigation.status, 'complete');
  const selected = { ...show, anilist_id: 3 };
  const future = { ...details, metadata_id: 3, status: 'NOT_YET_RELEASED', start_date: { year: 2027, month: 1 } };
  await navigation.select({ ...future, relations: sequence(3, 2) }, selected);
  assert.equal(seriesDate(navigation.parts[2]), 'January 2027');
  await navigation.select(future, selected);
  assert.equal(navigation.parts.length, 3);
  assert.equal(calls, 2);
  await navigation.select({ ...details, metadata_id: 4 }, { ...show, anilist_id: 4 });
  assert.deepEqual(navigation.parts, []);
});

test('late results cannot replace a standalone page or continue after disposal', async () => {
  for (const dispose of [false, true]) {
    const pending = Promise.withResolvers<SeriesLinks[]>();
    let calls = 0;
    const navigation = createSeriesNavigation(() => {
      calls++;
      return pending.promise;
    });
    const loading = navigation.select({ ...details, relations: start.links }, show);
    if (dispose) navigation.dispose();
    else await navigation.select({ ...details, relations: { edges: [] } }, show);
    assert.equal(navigation.isLoading(1), false);
    pending.resolve([sequence(1), sequence(3, 2, 4)]);
    await loading;
    assert.deepEqual(navigation.parts.map((part) => part.id), dispose ? [1, 2, 3] : []);
    assert.equal(calls, 1);
  }
});

test('reopening a dismissed overlay resumes expansion and ignores the earlier response', async () => {
  let calls = 0;
  const first = Promise.withResolvers<SeriesLinks[]>();
  const second = Promise.withResolvers<SeriesLinks[]>();
  const navigation = createSeriesNavigation(() => ++calls === 1 ? first.promise : second.promise);
  const current = { ...details, relations: start.links };
  const dismissed = navigation.select(current, show);
  navigation.dispose();
  await navigation.select(details, show);
  assert.equal(navigation.status, 'partial');
  const reopened = navigation.select(current, show);
  first.resolve([sequence(1), sequence(3, 2, 4)]);
  await dismissed;
  assert.equal(navigation.isLoading(1), true);
  second.resolve([sequence(1, undefined, 2), sequence(3, 2)]);
  await reopened;
  assert.equal(navigation.isLoading(1), false);
  assert.equal(navigation.status, 'complete');
  assert.equal(calls, 2);
  assert.deepEqual(navigation.parts.map((part) => part.id), [1, 2, 3]);
});

test('preview search and archive details both reach complete timelines without loading other episode lists', async () => {
  const client = createCatalogClient(callPreviewBackend, { cacheScope: 'preview' });
  const releases = createTorrentProviders(client, () => ['subsplease', 'nyaa']);
  const [middle] = (await releases.loadSearch('Golden Wind')).results;
  const preview = await releases.loadShow(catalogPage(middle.id), 'UTC', middle.id);
  const archive = await releases.loadShow('mushoku-tensei-s3', 'UTC');
  for (const [details, length] of [[preview, 10], [archive, 3]] as const) {
    const seed = seriesStart(details, { ...show, anilist_id: details.metadata_id });
    assert.ok(seed);
    let order: AniListRelationNode[] = [];
    const result = await expandSeries(seed, client.loadSeriesLinks, (parts) => order = parts, new AbortController().signal);
    assert.equal(result, 'complete');
    assert.equal(order.length, length);
    assert.equal(order[0].seasonYear, length === 10 ? 2012 : 2021);
    if (length === 10) {
      assert.equal(seriesDate(order.at(-1)!), 'June 2027');
      assert.equal(order[0].episodes, 26);
      assert.equal(order[4].episodes, 39);
      assert.equal(order[5].episodes, 12);
    }
  }
});
