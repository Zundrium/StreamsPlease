import assert from 'node:assert/strict';
import test from 'node:test';
import { callPreviewBackend } from '$lib/backend/preview/handlers';
import {
  catalogSourceLabel,
  normalizeCatalogResponse,
  type CatalogProvider,
  type CatalogRequest
} from '$lib/catalog/providers';

test('preview adapters expose the native catalog capabilities', async () => {
  const previewProviders: CatalogProvider[] = [
    { id: 'anilist', label: 'AniList', capabilities: ['search', 'season', 'recommendations'] },
    { id: 'myanimelist', label: 'MyAnimeList', capabilities: ['search', 'season', 'recommendations'] },
    { id: 'jikan', label: 'MyAnimeList (Jikan)', capabilities: ['search', 'season', 'recommendations'] },
    { id: 'kitsu', label: 'Kitsu', capabilities: ['search', 'season'] },
    { id: 'cinemeta', label: 'Cinemeta', category: 'general', capabilities: ['search'] }
  ];
  assert.deepEqual(await callPreviewBackend('catalog_providers'), previewProviders);
});

async function previewSearch(provider: string) {
  const request: CatalogRequest = { kind: 'search', query: 'Black' };
  const credentials = provider === 'myanimelist' ? { myAnimeListClientId: 'Client_ID-42' } : {};
  const data = await callPreviewBackend('catalog_request', { provider, request, ...credentials });
  return normalizeCatalogResponse(data, provider, request);
}

test('all preview search providers return the same canonical identities', async () => {
  const primary = await previewSearch('anilist');
  assert.ok(primary?.items.length);
  for (const provider of ['myanimelist', 'jikan', 'kitsu']) {
    const alternative = await previewSearch(provider);
    assert.deepEqual(alternative?.items, primary.items);
  }
});

test('preview recommendations include trailers and reject unsupported providers', async () => {
  const request: CatalogRequest = { kind: 'recommendations', ids: [1] };
  const recommendations = await callPreviewBackend('catalog_request', { provider: 'anilist', request });
  const result = normalizeCatalogResponse(recommendations, 'anilist', request);
  assert.ok(result?.items.length);
  assert.equal(result.items[0].trailer?.id, 'eRsGyueVLvQ');
  await assert.rejects(callPreviewBackend('catalog_request', { provider: 'kitsu', request }), /does not support/);
});

test('the source label includes the age of saved data', () => {
  const fetchedAt = Date.UTC(2026, 6, 1);
  const twoDaysLater = fetchedAt + 2 * 24 * 60 * 60_000;
  const source = { provider: 'jikan', label: 'Jikan', fetchedAt, cache: 'stale' } as const;
  assert.equal(catalogSourceLabel(source, twoDaysLater), 'Jikan · saved 2d ago');
});
