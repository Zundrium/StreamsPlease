import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_ARCHIVE, PREVIEW_INDEX } from '$lib/backend/preview/providers';
import { callPreviewBackend } from '$lib/backend/preview/handlers';
import { createCatalogClient } from '$lib/catalog/client';
import { normalizeSearchResponse } from '$lib/catalog/cache';
import {
  expandSeries, seriesDate, seriesLinks, seriesListing, seriesProgress, seriesStart, type SeriesStart, type LoadSeriesLinks
} from '$lib/catalog/series';
import { createSeriesNavigation, type SeriesNavigation } from '$lib/catalog/series.svelte';
import { RatingIndex } from '$lib/ratings/model';
import { catalogPage, createTorrentProviders } from '$lib/torrent/providers';
import type { AniListRelationNode, SeriesLinks, ShowDetails } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';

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
const details: ShowDetails = {
  title: 'Second', slug: 'second', image_url: '', synopsis: '', episode: {}, batch: {},
  year: 2018, metadata_id: 2
};
const start: SeriesStart = { current: part(2), links: sequence(2, 1, 3) };

const ignoredEdges = [
  { relationType: 'SIDE_STORY', node: part(3) },
  { relationType: 'PREQUEL', node: part(3, { type: 'MANGA' }) },
  { relationType: 'PARENT', node: part(1) },
  { relationType: 'SEQUEL', node: part(2) },
  { relationType: 'SEQUEL', node: part(2_147_483_648) }
];

test('missing or malformed relations cannot enable the timeline button', () => {
  assert.equal(seriesStart(details, show), undefined);
  assert.equal(seriesStart({ ...details, relations: { edges: ignoredEdges } }, show), undefined);
  assert.deepEqual(seriesLinks(2, [null, {}, { relationType: 'SEQUEL', node: { id: 1 } }])?.edges, []);
  assert.equal(seriesLinks(2, 'invalid'), undefined);
});

test('only a distinct anime prequel or sequel matching the current identity starts the timeline', () => {
  for (const relationType of ['PREQUEL', 'SEQUEL']) {
    const node = part(3, { format: 'MOVIE', idMal: 73, startDate: { year: 2027, month: 1 } });
    const relations = { edges: [...ignoredEdges, { relationType, node }] };
    const result = seriesStart({ ...details, relations }, show);
    assert.deepEqual(result?.links.edges, [{ relationType, node }]);
    assert.equal(result?.current.seasonYear, 2018);
    assert.equal(seriesStart({ ...details, relations }, { ...show, anilist_id: 1 }), undefined);
    assert.equal(seriesStart({ ...details, metadata_id: undefined, relations }, show)?.current.id, 2);
  }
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

function timelineUpdates() {
  const updates: number[][] = [];
  const update = (parts: AniListRelationNode[]) => updates.push(parts.map((part) => part.id));
  return { updates, update };
}

test('outages preserve known titles', async () => {
  const { updates, update } = timelineUpdates();
  const controller = new AbortController();
  const unavailable = await expandSeries(start, async () => { throw new Error('offline'); }, update, controller.signal);
  assert.equal(unavailable, 'partial');
  assert.deepEqual(updates, [[1, 2, 3]]);
});

test('cancellation stops late expansion', async () => {
  const { updates, update } = timelineUpdates();
  const controller = new AbortController();
  const cancelled = await expandSeries(start, async () => {
    controller.abort();
    return [sequence(3, 2, 4)];
  }, update, controller.signal);
  assert.equal(cancelled, 'cancelled');
  assert.deepEqual(updates.at(-1), [1, 2, 3]);
});

test('unbounded graphs stop after at most 48 titles', async () => {
  const { updates, update } = timelineUpdates();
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

const watching: LibraryEntry = {
  anilistId: 2, slug: 'second', title: 'Second', following: true, imageUrl: '', status: 'FINISHED',
  availableEpisodes: ['01', '02'], watchedEpisodes: ['01'], episodeCount: 2, addedAt: '', updatedAt: ''
};

const ratings = new RatingIndex([
  { title: 'Second', anilistId: 2, score: 9 },
  { title: 'Third', malId: 7, listStatus: 'Completed', score: 8 },
  { title: 'Fourth', slug: 'fourth', score: 6 }
]);

test('series progress uses personal completion independently of release status', () => {
  const finished = part(2, { status: 'FINISHED', idMal: 4 });
  assert.deepEqual(seriesProgress(finished, undefined, ratings), { status: 'Not started', score: 9 });
  assert.equal(seriesProgress(finished, watching, ratings).status, 'Watching');
  const all = { ...watching, watchedEpisodes: ['01', '02'] };
  assert.deepEqual(seriesProgress(finished, all, ratings), { status: 'Completed', score: 9 });
  assert.deepEqual(seriesProgress(part(9), all, ratings), { status: 'Not started', score: undefined });
  assert.equal(seriesProgress(part(2), { ...all, status: 'RELEASING', episodeCount: 4 }, ratings).status, 'Watching');
});

test('series scores follow MAL IDs and provider slugs without implying progress', () => {
  assert.deepEqual(seriesProgress(part(3, { idMal: 7 }), undefined, ratings), { status: 'Completed', score: 8 });
  assert.equal(seriesProgress(part(4), undefined, ratings, 'fourth').score, 6);
  assert.deepEqual(seriesProgress(part(4, { status: 'NOT_YET_RELEASED' }), undefined, ratings),
    { status: 'Not started', score: undefined });
});

const third = part(3, { status: 'FINISHED', episodes: 12, idMal: 7 });

test('marking a related title keeps only its own provider identity and never invents releases', () => {
  const { details, show } = seriesListing(third);
  assert.equal(details.slug, catalogPage(3));
  assert.equal(details.metadata_id, 3);
  assert.equal(details.mal_id, 7);
  assert.equal(details.episode_count, 12);
  assert.equal(show.anilist_id, 3);
  assert.deepEqual(details.episode, {});
});

test('only a matching library entry supplies a slug for a related title', () => {
  const entry: LibraryEntry = {
    anilistId: 3, slug: 'existing', title: 'Third', following: true, imageUrl: '', status: 'FINISHED',
    availableEpisodes: ['01'], watchedEpisodes: [], episodeCount: 12, addedAt: '', updatedAt: ''
  };
  assert.equal(seriesListing(third, entry).show.page, 'existing');
  assert.equal(seriesListing(part(2), entry).show.page, catalogPage(2));
});

function seriesClient() {
  const clock = { now: 1 };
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
  }, { now: () => clock.now });
  return { client, clock, callCount: () => calls };
}

test('invalid series IDs are rejected locally and unexpected response IDs are rejected', async () => {
  const { client, callCount } = seriesClient();
  for (const ids of [[], [0], [1, 1], [1.5], [2_147_483_648], Array.from({ length: 9 }, (_, i) => i + 1)]) {
    await assert.rejects(client.loadSeriesLinks(ids), /Invalid series/);
  }
  assert.equal(callCount(), 0);
  await assert.rejects(client.loadSeriesLinks([1]), /Unexpected/);
});

test('after an invalid response, shared series requests reuse neighboring links until expiry', async () => {
  const { client, clock, callCount } = seriesClient();
  await assert.rejects(client.loadSeriesLinks([1]), /Unexpected/);
  const [first, second] = await Promise.all([client.loadSeriesLinks([3, 1]), client.loadSeriesLinks([1, 3])]);
  assert.deepEqual(first.map((row) => row.id), [3, 1]);
  assert.deepEqual(second.map((row) => row.id), [1, 3]);
  assert.deepEqual(await client.loadSeriesLinks([2]), [sequence(2, 1, 3)]);
  assert.equal(callCount(), 2);
  clock.now += 300_001;
  await client.loadSeriesLinks([2]);
  assert.equal(callCount(), 3);
});

function evictingClient(now: () => number) {
  const responses = [
    [sequence(1, undefined, 2), sequence(2, 1)],
    [],
    [{ id: 2, edges: [{ relationType: 'SEQUEL', node: part(-1) }] }],
    [sequence(2), sequence(2)]
  ];
  return createCatalogClient(async <T>(): Promise<T> => responses.shift() as T,
    { maxEntries: 1, now });
}

test('requested links survive cache eviction and an omitted refresh does not resurrect expired links', async () => {
  let now = 1;
  const client = evictingClient(() => now);
  assert.deepEqual((await client.loadSeriesLinks([1, 2])).map((row) => row.id), [1, 2]);
  now += 300_001;
  assert.deepEqual(await client.loadSeriesLinks([2]), []);
  await assert.rejects(client.loadSeriesLinks([2]), /Invalid series/);
  await assert.rejects(client.loadSeriesLinks([2]), /Invalid series/);
});

function stagedNavigation() {
  const first = Promise.withResolvers<SeriesLinks[]>();
  const next = Promise.withResolvers<SeriesLinks[]>();
  const secondRequest = Promise.withResolvers<void>();
  const navigation = createSeriesNavigation((ids) => {
    if (ids.includes(1)) return first.promise;
    secondRequest.resolve();
    return next.promise;
  });
  const pending = () => navigation.parts.filter((part) => navigation.isLoading(part.id)).map((part) => part.id);
  return { first, next, secondRequest, navigation, pending };
}

test('only installments in the current request show a loading placeholder', async () => {
  const { first, next, secondRequest, navigation, pending } = stagedNavigation();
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

async function retryPartialTimeline(navigation: SeriesNavigation) {
  await navigation.select({ ...details, relations: start.links }, show);
  assert.equal(navigation.status, 'partial');
  assert.deepEqual(navigation.parts.map((part) => part.id), [1, 2, 3]);
  assert.equal(navigation.isLoading(1), false);
  const retry = navigation.retry();
  assert.equal(navigation.isLoading(1), true);
  await retry;
  assert.equal(navigation.isLoading(1), false);
  assert.equal(navigation.status, 'complete');
}

function offlineNavigation() {
  let calls = 0;
  const navigation = createSeriesNavigation(async () => {
    if (++calls === 1) throw new Error('offline');
    return [sequence(1, undefined, 2), sequence(3, 2)];
  });
  return { navigation, callCount: () => calls };
}

test('switching installments reuses the order and fills in release details after a retry', async () => {
  const { navigation, callCount } = offlineNavigation();
  await retryPartialTimeline(navigation);
  const selected = { ...show, anilist_id: 3 };
  const future = { ...details, metadata_id: 3, status: 'NOT_YET_RELEASED', start_date: { year: 2027, month: 1 } };
  await navigation.select({ ...future, relations: sequence(3, 2) }, selected);
  assert.equal(seriesDate(navigation.parts[2]), 'January 2027');
  await navigation.select(future, selected);
  assert.equal(navigation.parts.length, 3);
  assert.equal(callCount(), 2);
  await navigation.select({ ...details, metadata_id: 4 }, { ...show, anilist_id: 4 });
  assert.deepEqual(navigation.parts, []);
});

function pendingNavigation() {
  const pending = Promise.withResolvers<SeriesLinks[]>();
  let calls = 0;
  const navigation = createSeriesNavigation(() => {
    calls++;
    return pending.promise;
  });
  return { pending, navigation, callCount: () => calls };
}

test('late results cannot replace a standalone page or continue after disposal', async () => {
  for (const dispose of [false, true]) {
    const { pending, navigation, callCount } = pendingNavigation();
    const loading = navigation.select({ ...details, relations: start.links }, show);
    if (dispose) navigation.dispose();
    else await navigation.select({ ...details, relations: { edges: [] } }, show);
    assert.equal(navigation.isLoading(1), false);
    pending.resolve([sequence(1), sequence(3, 2, 4)]);
    await loading;
    assert.deepEqual(navigation.parts.map((part) => part.id), dispose ? [1, 2, 3] : []);
    assert.equal(callCount(), 1);
  }
});

async function dismissedOverlay() {
  let calls = 0;
  const first = Promise.withResolvers<SeriesLinks[]>();
  const second = Promise.withResolvers<SeriesLinks[]>();
  const navigation = createSeriesNavigation(() => ++calls === 1 ? first.promise : second.promise);
  const current = { ...details, relations: start.links };
  const dismissed = navigation.select(current, show);
  navigation.dispose();
  await navigation.select(details, show);
  assert.equal(navigation.status, 'partial');
  return { first, second, current, dismissed, navigation, callCount: () => calls };
}

test('reopening a dismissed overlay resumes expansion and ignores the earlier response', async () => {
  const { first, second, current, dismissed, navigation, callCount } = await dismissedOverlay();
  const reopened = navigation.select(current, show);
  first.resolve([sequence(1), sequence(3, 2, 4)]);
  await dismissed;
  assert.equal(navigation.isLoading(1), true);
  second.resolve([sequence(1, undefined, 2), sequence(3, 2)]);
  await reopened;
  assert.equal(navigation.isLoading(1), false);
  assert.equal(navigation.status, 'complete');
  assert.equal(callCount(), 2);
  assert.deepEqual(navigation.parts.map((part) => part.id), [1, 2, 3]);
});

async function previewTimeline(details: ShowDetails, loadLinks: LoadSeriesLinks) {
  const seed = seriesStart(details, { ...show, anilist_id: details.metadata_id });
  assert.ok(seed);
  let order: AniListRelationNode[] = [];
  const result = await expandSeries(seed, loadLinks, (parts) => order = parts, new AbortController().signal);
  assert.equal(result, 'complete');
  return order;
}

test('preview search reaches a complete timeline without loading other episode lists', async () => {
  const client = createCatalogClient(callPreviewBackend, { cacheScope: 'preview' });
  const releases = createTorrentProviders(client, () => [PREVIEW_ARCHIVE, PREVIEW_INDEX]);
  const [middle] = (await releases.loadSearch('Golden Wind')).results;
  const preview = await releases.loadShow(catalogPage(middle.id), 'UTC', middle.id);
  const order = await previewTimeline(preview, client.loadSeriesLinks);
  assert.equal(order.length, 10);
  assert.equal(order[0].seasonYear, 2012);
  assert.equal(seriesDate(order.at(-1)!), 'June 2027');
  assert.equal(order[0].episodes, 26);
  assert.equal(order[4].episodes, 39);
  assert.equal(order[5].episodes, 12);
});

test('preview archive details reach a complete timeline without loading other episode lists', async () => {
  const client = createCatalogClient(callPreviewBackend, { cacheScope: 'preview' });
  const releases = createTorrentProviders(client, () => [PREVIEW_ARCHIVE, PREVIEW_INDEX]);
  const archive = await releases.loadShow('mushoku-tensei-s3', 'UTC');
  const order = await previewTimeline(archive, client.loadSeriesLinks);
  assert.equal(order.length, 3);
  assert.equal(order[0].seasonYear, 2021);
});
