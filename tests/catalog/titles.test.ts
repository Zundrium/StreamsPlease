import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogClient } from '$lib/catalog/client';
import { createCatalogCoordinator } from '$lib/catalog/coordinator';
import { normalizeSearchResponse, titlePage } from '$lib/catalog/normalize';
import type { CatalogProvider } from '$lib/catalog/providers';
import type { BackendCall } from '$lib/backend/command-contract';
import { backend, providers } from './backend';

const film = { id: 63350, page: 'imdb-tt0063350', title: { english: 'Example Film' }, format: 'MOVIE' };
const registry: CatalogProvider[] = [
  ...providers, { id: 'cinemeta', label: 'Cinemeta', category: 'general', capabilities: ['search'] }
];

test('title pages name one film, series or season', () => {
  assert.deepEqual(titlePage('imdb-tt0063350'), { id: 'tt0063350' });
  assert.deepEqual(titlePage('imdb-tt0903747-s12'), { id: 'tt0903747', season: 12 });
  for (const page of ['imdb-tt12', 'imdb-tt0903747-s0', 'imdb-tt0903747-s', 'anilist-1', 'tt0903747']) {
    assert.equal(titlePage(page), undefined, page);
  }
});

test('equal IDs from different catalogs stay separate and an invalid page is refused', () => {
  const both = normalizeSearchResponse([{ id: 63350, title: { romaji: 'Anime' } }, film]);
  assert.deepEqual(both?.map(({ page }) => page), [undefined, film.page]);
  assert.equal(normalizeSearchResponse([{ ...film, page: 'other' }]), undefined);
});

test('each category only asks its own catalogs and keeps its own results', async () => {
  const calls: string[] = [];
  const coordinator = createCatalogCoordinator(backend((provider, request) => {
    calls.push(provider);
    assert.deepEqual(request, { kind: 'search', query: 'Example' });
    if (provider !== 'cinemeta') throw new Error('offline');
    return { provider, items: [film], warnings: [] };
  }, registry));
  const general = await coordinator.load({ kind: 'search', query: 'Example', category: 'general' });
  assert.equal(general.data.items[0].page, film.page);
  assert.deepEqual(calls, ['cinemeta']);
  await assert.rejects(coordinator.load({ kind: 'search', query: 'Example' }), /unavailable/);
  assert.deepEqual(calls, ['cinemeta', 'anilist', 'jikan']);
});

test('a season page loads its own season and reports one that disappeared', async () => {
  const calls: unknown[] = [];
  const season = (number: number) => ({ ...film, page: `imdb-tt0903747-s${number}`, format: 'TV' });
  const call = (async (name: string, args: unknown) => {
    calls.push([name, args]);
    return [season(1), season(2)];
  }) as BackendCall;
  const client = createCatalogClient(call);
  assert.equal((await client.loadTitle('imdb-tt0903747-s2')).page, 'imdb-tt0903747-s2');
  assert.equal((await client.loadSeasons('imdb-tt0903747')).length, 2);
  await assert.rejects(client.loadTitle('imdb-tt0903747-s3'), /no longer in the catalog/);
  assert.deepEqual(calls, [['catalog_titles', { id: 'tt0903747', series: true }]]);
});
