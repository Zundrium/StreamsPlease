import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCatalogCache,
  normalizeProviderIndex,
  normalizeSearchResponse,
  normalizeRelationNode,
  normalizeSeasonResponse
} from '$lib/catalog/cache';
import type { AniListSeasonResponse } from '$lib/catalog/types';
import { MemoryStorage } from '../support/memory-storage.ts';

function seasonResponse(): AniListSeasonResponse {
  return {
    season: 'SUMMER',
    year: 2026,
    shows: [{ id: 1, title: { romaji: 'Preview Show' }, season: 'SUMMER', seasonYear: 2026 }]
  };
}

test('catalog cache rejects malformed nested AniList fields', () => {
  const show = seasonResponse().shows[0];
  const malformedShows = [
    { ...show, title: { romaji: 'Preview Show', english: 42 } },
    { ...show, synonyms: { unsafe: true } },
    { ...show, relations: { edges: {} } },
    { ...show, nextAiringEpisode: { episode: 1, airingAt: {} } }
  ];
  for (const malformedShow of malformedShows) {
    assert.equal(normalizeSeasonResponse({ season: 'SUMMER', year: 2026, shows: [malformedShow] }), undefined);
  }
});

test('catalog cache omits null optional fields', () => {
  const season = seasonResponse();
  const show = {
    ...season.shows[0],
    title: { romaji: 'Preview Show', english: null },
    synonyms: null,
    coverImage: null,
    relations: null,
    nextAiringEpisode: null
  };
  const normalized = normalizeSeasonResponse({ ...season, shows: [show] });
  assert.deepEqual(normalized?.shows[0], season.shows[0]);
});

test('season cache keeps the first result for a duplicate AniList ID', () => {
  const normalized = normalizeSeasonResponse({
    season: 'SUMMER',
    year: 2026,
    shows: [
      { id: 1, title: { romaji: 'First' }, season: 'SUMMER', seasonYear: 2026 },
      { id: 1, title: { romaji: 'Duplicate' }, season: 'SUMMER', seasonYear: 2026 }
    ]
  });
  assert.deepEqual(normalized?.shows.map((show) => show.title.romaji), ['First']);
});

test('provider index keeps unique backend-safe slugs', () => {
  assert.deepEqual(normalizeProviderIndex({
    shows: [{ title: 'Preview', page: 'preview-show-2' }, { title: 'Duplicate', page: 'preview-show-2' }]
  }), { shows: [{ title: 'Preview', page: 'preview-show-2' }] });
  assert.equal(normalizeProviderIndex({ shows: [{ title: 'Unsafe', page: '../preview' }] }), undefined);
  assert.equal(normalizeProviderIndex({ shows: [{ title: 'Uppercase', page: 'Preview' }] }), undefined);
});

test('catalog cache keeps preview data separate and tolerates failed writes', () => {
  const storage = new MemoryStorage();
  const preview = createCatalogCache({ storage, scope: 'preview', now: () => 1_000 });
  const native = createCatalogCache({ storage, scope: 'native', now: () => 1_000 });
  preview.saveIndex('archive', { shows: [{ title: ' Preview ', page: 'preview' }] });

  assert.deepEqual(preview.loadIndex('archive', 1_000), { shows: [{ title: 'Preview', page: 'preview' }] });
  assert.equal(native.loadIndex('archive', 1_000), undefined);

  const unwritable = createCatalogCache({
    storage: { getItem: () => null, setItem: () => { throw new Error('full'); } },
    now: () => 1_000
  });
  assert.doesNotThrow(() => unwritable.saveIndex('archive', { shows: [{ title: 'Preview', page: 'preview' }] }));
});

const malformedMetadata = [
  { startDate: { month: 13 } },
  { endDate: { day: 0 } },
  { genres: ['Drama', 42] },
  { coverImage: { color: false } },
  { trailer: { id: 'preview', site: '', thumbnail: null } },
  { nextAiringEpisode: { episode: 1, airingAt: 55, timeUntilAiring: -1 } },
  { relations: { edges: [{ node: { id: 2, title: { english: ' ' } } }] } }
];

test('season and search metadata share strict validation of optional fields', () => {
  const valid = seasonResponse().shows[0];
  for (const fields of malformedMetadata) {
    const shows = [{ ...valid, ...fields }];
    assert.equal(normalizeSeasonResponse({ ...seasonResponse(), shows }), undefined);
    assert.equal(normalizeSearchResponse(shows), undefined);
  }
});

test('season and search results strip unknown properties and retain zero values', () => {
  const valid = seasonResponse().shows[0];
  const show = { ...valid, idMal: null, popularity: 0, untrusted: 99, title: { ...valid.title, original: 'Ignored' } };
  const expected = { ...valid, popularity: 0 };
  assert.deepEqual(normalizeSeasonResponse({ ...seasonResponse(), shows: [show] })?.shows, [expected]);
  assert.deepEqual(normalizeSearchResponse([show]), [expected]);
});

test('related series reject invalid provider IDs and keep only supported nested fields', () => {
  const part = { id: 1, title: { english: 'First' }, type: 'ANIME' };
  assert.equal(normalizeRelationNode({ ...part, idMal: 2_147_483_648 }), undefined);
  assert.equal(normalizeRelationNode({ ...part, episodes: 100_001 }), undefined);
  assert.equal(normalizeRelationNode({ ...part, seasonYear: 1900 }), undefined);
  assert.deepEqual(normalizeRelationNode({ ...part, relations: { edges: [] }, trailer: {} }), part);
});
