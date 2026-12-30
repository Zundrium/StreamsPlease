import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterReviewedRecommendations,
  matchAvailableRecommendations,
  mergeRecommendationDetails,
  recommendationSeedIds
} from '$lib/discovery/recommendations';
import { createRecommendationDiscovery } from '$lib/discovery/recommendations.svelte';
import { normalizeSearchResponse } from '$lib/catalog/cache';
import type { CatalogSearchResponse } from '$lib/catalog/providers';
import type { CatalogMedia } from '$lib/catalog/types';
import type { DiscoveryVerdict, LibraryEntry } from '$lib/library/types';

function libraryEntry(
  anilistId: number | undefined,
  verdict: DiscoveryVerdict | undefined,
  checkedAt: string | undefined,
  slug = `anime-${anilistId ?? 'unknown'}`
): LibraryEntry {
  return {
    ...initialLibraryEntry(slug),
    anilistId,
    following: verdict === 'love',
    discoveryVerdict: verdict,
    checkedAt,
    updatedAt: checkedAt ?? '2025-01-01T00:00:00.000Z'
  };
}

function initialLibraryEntry(slug: string) {
  return {
    slug,
    title: slug,
    imageUrl: '',
    availableEpisodes: [],
    watchedEpisodes: [],
    addedAt: '2025-01-01T00:00:00.000Z'
  };
}

function media(id: number, title: string): CatalogMedia {
  return { id, title: { romaji: title } };
}

test('recommendation seeds use canonical IDs from the ten most recent loves', () => {
  const entries = Array.from({ length: 12 }, (_, index) =>
    libraryEntry(index + 1, 'love', `2026-01-${String(index + 1).padStart(2, '0')}T12:00:00.000Z`)
  );
  entries.push(libraryEntry(50, 'maybe', '2027-01-01T00:00:00.000Z'));
  entries.push(libraryEntry(undefined, 'love', '2028-01-01T00:00:00.000Z', 'missing-id'));
  entries.push(libraryEntry(12, 'love', '2026-01-12T12:00:00.000Z', 'duplicate'));

  assert.deepEqual(recommendationSeedIds(entries), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test('equally recent loved entries are ordered by canonical ID', () => {
  assert.deepEqual(
    recommendationSeedIds([
      libraryEntry(9, 'love', '2026-01-01T00:00:00.000Z'),
      libraryEntry(3, 'love', '2026-01-01T00:00:00.000Z')
    ]),
    [3, 9]
  );
});

const archive = [
  { title: 'Loose Match Adventure', page: 'loose-match-adventure' },
  { title: 'Exact Show', page: 'exact-show' },
  { title: 'Mapped Show', page: 'mapped-show' },
  { title: 'Mapped Show', page: 'mapped-show-copy' }
];

test('recommendations require confirmed archive matches and preserve provider order', () => {
  const recommendations = [media(1, 'Exact Show'), media(2, 'Loose Match'), media(3, 'Mapped Show')];
  const unmatched = matchAvailableRecommendations(recommendations, archive);
  assert.deepEqual(unmatched.map(({ anime }) => anime.id), [1]);
  const mapped = matchAvailableRecommendations(recommendations, archive, { '': { '3': 'mapped-show' } });
  assert.deepEqual(mapped.map(({ anime, provider }) => [anime.id, provider.page]), [
    [1, 'exact-show'],
    [3, 'mapped-show']
  ]);
});

function availableMatches() {
  return matchAvailableRecommendations(
    [media(1, 'First'), media(2, 'Second'), media(3, 'Third')],
    [
      { title: 'First', page: 'first' },
      { title: 'Second', page: 'second' },
      { title: 'Third', page: 'third' }
    ]
  );
}

test('reviewed recommendations are excluded by canonical ID or confirmed archive slug', () => {
  const remaining = filterReviewedRecommendations(availableMatches(), [
    libraryEntry(1, 'pass', '2026-01-01T00:00:00.000Z', 'old-first'),
    libraryEntry(undefined, 'maybe', '2026-01-02T00:00:00.000Z', 'second'),
    libraryEntry(3, undefined, undefined, 'third')
  ]);

  assert.deepEqual(remaining.map(({ anime }) => anime.id), [3]);
});

const richRecommendation: CatalogMedia = {
  id: 42,
  idMal: 84,
  title: { romaji: 'Rich recommendation' },
  description: 'Synopsis',
  trailer: { id: 'video', site: 'youtube', thumbnail: 'https://example.com/trailer.jpg' },
  coverImage: { extraLarge: 'https://example.com/poster.jpg' },
  bannerImage: 'https://example.com/banner.jpg',
  genres: ['Adventure'],
  season: 'SPRING',
  seasonYear: 2024,
  startDate: { year: 2024, month: 4, day: 1 },
  endDate: { year: 2024, month: 6, day: 24 },
  format: 'TV',
  status: 'FINISHED',
  episodes: 12,
  duration: 24,
  averageScore: 82,
  popularity: 10_000,
  siteUrl: 'https://anilist.co/anime/42',
  nextAiringEpisode: { episode: 2, airingAt: 1_800_000_000, timeUntilAiring: 60 },
  relations: { edges: [{ relationType: 'PREQUEL', node: { id: 41, title: { romaji: 'Earlier' } } }] }
};

test('search normalization preserves rich recommendation fields', () => {
  const normalized = normalizeSearchResponse([richRecommendation]);
  assert.equal(normalized?.[0].description, 'Synopsis');
  assert.equal(normalized?.[0].trailer?.thumbnail, 'https://example.com/trailer.jpg');
  assert.deepEqual(normalized?.[0].startDate, { year: 2024, month: 4, day: 1 });
  assert.equal(normalized?.[0].nextAiringEpisode?.episode, 2);
  assert.equal(normalized?.[0].relations?.edges?.[0].node?.id, 41);
  assert.equal(normalizeSearchResponse([{ id: 1, title: { romaji: 'Bad' }, startDate: { month: 13 } }]), undefined);
});

function providerDetails() {
  return {
    title: 'Provider title',
    synopsis: 'Provider synopsis',
    image_url: '/provider.jpg',
    slug: 'recommended-show',
    episode: { '01': { time: '', release_date: '', show: 'Provider title', episode: '01', downloads: [] } },
    batch: {}
  };
}

const canonicalDetails: CatalogMedia = {
  id: 42,
  title: { english: 'Canonical title' },
  description: 'Recommendation synopsis',
  trailer: { id: 'video', site: 'youtube', thumbnail: 'https://example.com/trailer.jpg' },
  coverImage: { extraLarge: 'https://example.com/poster.jpg' },
  genres: ['Adventure'],
  startDate: { year: 2024, month: 4, day: 1 },
  format: 'TV',
  episodes: 12,
  siteUrl: 'https://anilist.co/anime/42'
};

test('recommendation metadata enriches provider-only details without losing episodes', () => {
  const merged = mergeRecommendationDetails(providerDetails(), canonicalDetails, 'AniList');
  assert.equal(merged.title, 'Canonical title');
  assert.equal(merged.metadata_id, 42);
  assert.equal(merged.metadata_source, 'AniList');
  assert.equal(merged.trailer?.id, 'video');
  assert.equal(merged.start_date?.year, 2024);
  assert.equal(merged.episode_count, 12);
  assert.ok(merged.episode['01']);
});

function recordedRecommendations() {
  const calls: number[][] = [];
  const state = createRecommendationDiscovery(async (ids) => {
    calls.push(ids);
    return { results: [media(ids[0], 'Recommendation')] };
  });
  return { state, calls };
}

function lovedEntries() {
  return [libraryEntry(1, 'love', '2026-01-01T00:00:00.000Z')];
}

test('recommendation state snapshots seeds until explicit refresh', async () => {
  const { state, calls } = recordedRecommendations();
  const entries = lovedEntries();
  await state.enter(entries);
  entries.push(libraryEntry(2, 'love', '2026-01-02T00:00:00.000Z'));
  await Promise.resolve();
  assert.deepEqual(calls, [[1]]);
  assert.deepEqual(state.seedIds, [1]);
  await state.refresh(entries);
  assert.deepEqual(calls, [[1], [2, 1]]);
  assert.deepEqual(state.seedIds, [2, 1]);
  state.dispose();
});

function failingRecommendations() {
  const failed = Promise.withResolvers<CatalogSearchResponse>();
  let attempts = 0;
  const state = createRecommendationDiscovery(() => {
    attempts += 1;
    return attempts === 1
      ? failed.promise
      : Promise.resolve({ results: [media(2, 'Recovered')] });
  });
  return { state, failed };
}

test('recommendation state exposes loading and recovers from an error on retry', async () => {
  const { state, failed } = failingRecommendations();
  const entries = lovedEntries();
  const first = state.enter(entries);
  assert.equal(state.loading, true);
  failed.reject(new Error('Recommendations offline'));
  await first;
  assert.equal(state.loading, false);
  assert.equal(state.error, 'Recommendations offline');
  await state.refresh(entries);
  assert.equal(state.error, '');
  assert.equal(state.catalog?.results[0].id, 2);
  state.dispose();
});

function pendingRecommendations() {
  const first = Promise.withResolvers<CatalogSearchResponse>();
  const second = Promise.withResolvers<CatalogSearchResponse>();
  const pending = [first, second];
  const state = createRecommendationDiscovery(() => pending.shift()!.promise);
  return { state, first, second };
}

test('a late recommendation response cannot overwrite a refresh', async () => {
  const { state, first, second } = pendingRecommendations();
  const entries = lovedEntries();
  const oldRequest = state.enter(entries);
  const newRequest = state.refresh(entries);
  second.resolve({ results: [media(2, 'New')] });
  await newRequest;
  first.resolve({ results: [media(1, 'Old')] });
  await oldRequest;
  assert.equal(state.catalog?.results[0].id, 2);
  state.dispose();
});

test('a mode change ignores a pending recommendation failure and disposal prevents re-entry', async () => {
  const { state, first, second } = pendingRecommendations();
  const entries = lovedEntries();
  const opened = state.enter(entries);
  first.resolve({ results: [media(1, 'Old')] });
  await opened;
  const switched = state.refresh(entries);
  state.leave();
  second.reject(new Error('Late failure'));
  await switched;
  assertInactive(state);
  state.dispose();
  await state.enter(entries);
  assert.equal(state.active, false);
});

function assertInactive(state: ReturnType<typeof createRecommendationDiscovery>) {
  assert.equal(state.active, false);
  assert.equal(state.catalog, null);
  assert.equal(state.error, '');
  assert.equal(state.loading, false);
}

test('a detached refresh without eligible seeds supersedes a pending discovery request', async () => {
  const request = Promise.withResolvers<CatalogSearchResponse>();
  const state = createRecommendationDiscovery(() => request.promise);
  const { enter, refresh, leave } = state;
  const pending = enter([libraryEntry(8, 'love', undefined)]);
  assert.equal(state.loading, true);
  assert.equal(await refresh([]), null);
  request.resolve({ results: [media(9, 'Result')] });
  assert.equal(await pending, null);
  assert.equal(state.catalog, null);
  assert.equal(state.loading, false);
  assert.deepEqual(state.seedIds, []);
  leave();
  assert.equal(state.active, false);
});
