import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogCoordinator } from '$lib/catalog/coordinator';
import { createCatalogResultCache } from '$lib/catalog/result-cache';
import {
  normalizeCatalogProviders,
  normalizeCatalogResponse,
  type CatalogProvider,
  type CatalogProviderResponse,
  type CatalogRequest
} from '$lib/catalog/providers';
import type { CatalogMedia } from '$lib/catalog/types';
import { backend, official, officialAndJikan, providers, searchProviders, type CatalogArguments } from './backend';
import { MemoryStorage } from '../support/memory-storage.ts';

const request: CatalogRequest = { kind: 'search', query: 'Example' };
const seasonRequest: CatalogRequest = { kind: 'season', season: 'SUMMER', year: 2026 };
const items: CatalogMedia[] = [{ id: 42, idMal: 84, title: { romaji: 'Example' }, season: 'SUMMER', seasonYear: 2026 }];
const response = (provider = 'anilist', season = false): CatalogProviderResponse => ({
  provider, items, warnings: [], ...(season ? { season: 'SUMMER', year: 2026 } : {})
});
const initialTime = Date.UTC(2026, 6, 1);

test('coordinator shares requests and uses healthy primary including a genuine empty result', async () => {
  const calls: string[] = [];
  const client = createCatalogCoordinator(backend((provider) => {
    calls.push(provider);
    return { ...response(provider), items: [] };
  }));
  const first = client.load(request);
  assert.equal(first, client.load({ kind: 'search', query: ' example ' }));
  assert.equal((await first).data.items.length, 0);
  assert.equal((await client.load(request)).provenance.cache, 'fresh');
  assert.deepEqual(calls, ['anilist']);
});

const resultsKey = 'streamsplease.catalog-results.v1';

async function savedSearch() {
  const storage = new MemoryStorage();
  const options = { storage, now: () => initialTime };
  await createCatalogCoordinator(backend(() => response()), options).load(request);
  return { storage, stored: storage.getItem(resultsKey) };
}

test('saved primary results precede alternative providers and retain their original age after restart', async () => {
  const { storage, stored } = await savedSearch();
  const options = { storage, now: () => initialTime + 6 * 60_000 };
  const calls: string[] = [];
  const offline = createCatalogCoordinator(backend((provider) => {
    calls.push(provider);
    throw new Error('HTTP 403');
  }), options);
  const result = await offline.load(request);
  assert.equal(result.provenance.cache, 'stale');
  assert.equal(result.provenance.fetchedAt, initialTime);
  assert.match(result.cacheWarning ?? '', /Showing saved catalog data/);
  assert.equal(storage.getItem(resultsKey), stored);
  assert.deepEqual(calls, ['anilist']);
});

function fallbackClient(storage: MemoryStorage) {
  const options = { storage, now: () => initialTime };
  const client = createCatalogCoordinator(backend((provider) => {
    if (provider === 'anilist') throw new Error('HTTP 403');
    return { ...response(provider), warnings: ['2 unmapped items omitted.'] };
  }), options);
  return { client, options };
}

test('alternative results retain canonical identities and explain missing items', async () => {
  const { client } = fallbackClient(new MemoryStorage());
  const result = await client.load(request);
  assert.equal(result.data.items[0].id, 42);
  assert.equal(result.data.items[0].idMal, 84);
  assert.equal(result.provenance.provider, 'jikan');
  assert.deepEqual(result.provenance.failedProviders, ['AniList']);
  assert.match(result.cacheWarning ?? '', /Catalog refresh failed: AniList: HTTP 403/);
  assert.match(result.cacheWarning ?? '', /2 unmapped items/);
  assert.match(result.cacheWarning ?? '', /alternative catalog/);
});

test('the persistent cache preserves alternative source and coverage warnings', async () => {
  const { client, options } = fallbackClient(new MemoryStorage());
  await client.load(request);
  const restarted = createCatalogCoordinator(backend(() => { throw new Error('offline'); }), options);
  const cached = await restarted.load(request);
  assert.equal(cached.provenance.provider, 'jikan');
  assert.equal(cached.provenance.cache, 'fresh');
  assert.match(cached.cacheWarning ?? '', /2 unmapped items/);
});

function kitsuFallback() {
  const registry: CatalogProvider[] = [...providers, { id: 'kitsu', label: 'Kitsu', capabilities: ['search', 'season'] }];
  const calls: string[] = [];
  const client = createCatalogCoordinator(backend((provider, request) => {
    calls.push(provider);
    if (provider !== 'kitsu') throw new Error('offline');
    return response(provider, request.kind === 'season');
  }, registry));
  return { client, calls };
}

test('third provider fallback reports both failures for search and season, including cooldown reuse', async () => {
  const { client, calls } = kitsuFallback();
  for (const query of [request, seasonRequest]) {
    const result = await client.load(query);
    assert.equal(result.provenance.provider, 'kitsu');
    assert.deepEqual(result.provenance.failedProviders, ['AniList', 'Jikan']);
    assert.equal(result.data.items[0].id, 42);
  }
  assert.deepEqual(calls, ['anilist', 'jikan', 'kitsu', 'kitsu']);
});

function pendingAniList() {
  const calls: string[] = [];
  const first = Promise.withResolvers<CatalogProviderResponse>();
  const client = createCatalogCoordinator(backend((provider) => {
    calls.push(provider);
    if (provider === 'anilist') return first.promise;
    return response(provider);
  }, searchProviders));
  return { client, calls, releaseAniList: () => first.resolve(response()) };
}

test('selected provider order applies to new requests without joining an older pending order', async () => {
  const { client, calls, releaseAniList } = pendingAniList();
  const oldOrder = client.load(request, ['anilist', 'jikan', 'kitsu']);
  const newOrder = client.load(request, ['kitsu', 'jikan', 'anilist']);
  assert.notEqual(oldOrder, newOrder);
  assert.equal((await newOrder).provenance.provider, 'kitsu');
  releaseAniList();
  assert.equal((await oldOrder).provenance.provider, 'anilist');
  assert.deepEqual(calls, ['anilist', 'kitsu']);
});

test('new registered providers work without coordinator changes; unsupported capabilities are skipped', async () => {
  const registry: CatalogProvider[] = [
    { id: 'search-only', label: 'Search only', capabilities: ['search'] },
    { id: 'future-provider', label: 'Future provider', capabilities: ['season'] }
  ];
  const calls: string[] = [];
  const client = createCatalogCoordinator(backend((provider) => {
    calls.push(provider);
    return response(provider, true);
  }, registry));
  assert.equal((await client.load(seasonRequest)).provenance.provider, 'future-provider');
  assert.deepEqual(calls, ['future-provider']);
  const unsupported = createCatalogCoordinator(backend(() => { throw new Error('must not call'); }, registry.slice(0, 1)));
  await assert.rejects(unsupported.load(seasonRequest), /No catalog provider supports season/);
});

function offlinePrimary() {
  const status = { offline: true, now: initialTime };
  const calls: string[] = [];
  const client = createCatalogCoordinator(backend((provider) => {
    calls.push(provider);
    if (provider === 'anilist' && status.offline) throw new Error('offline');
    return response(provider);
  }), { now: () => status.now });
  return { client, calls, status };
}

test('cooldowns apply across queries and primary recovery supersedes cached fallback', async () => {
  const { client, calls, status } = offlinePrimary();
  await client.load(request);
  await client.load({ kind: 'search', query: 'other' });
  assert.deepEqual(calls, ['anilist', 'jikan', 'jikan']);
  status.offline = false;
  status.now += 60_001;
  assert.equal((await client.load(request)).provenance.provider, 'anilist');
  assert.equal(calls.at(-1), 'anilist');
});

test('malformed provider results and wrong season data fail over, never become cached empty success', async () => {
  const client = createCatalogCoordinator(backend((provider) =>
    provider === 'anilist' ? { ...response(provider, true), year: 2025 } : response(provider, true)));
  assert.equal((await client.load(seasonRequest)).provenance.provider, 'jikan');
  const invalid = createCatalogCoordinator(backend(() => ({ provider: 'jikan', items: [{}], warnings: [] })));
  await assert.rejects(invalid.load(request), /Invalid catalog response/);
  assert.equal(normalizeCatalogResponse(response('jikan'), 'anilist', request), undefined);
});

const recommendationRegistry: CatalogProvider[] = [
  { id: 'myanimelist', label: 'MyAnimeList', capabilities: ['recommendations'] },
  { id: 'jikan', label: 'MyAnimeList (Jikan)', capabilities: ['recommendations'] },
  { id: 'kitsu', label: 'Kitsu', capabilities: ['search'] }
];

test('recommendations skip unconfigured official MyAnimeList without an outage warning', async () => {
  const calls: CatalogArguments[] = [];
  const client = createCatalogCoordinator(backend((_provider, _request, args) => {
    calls.push(args);
    return response('jikan');
  }, recommendationRegistry));
  const result = await client.load({ kind: 'recommendations', ids: [42] }, ['myanimelist', 'jikan']);
  assert.equal(result.provenance.provider, 'jikan');
  assert.equal(result.provenance.failedProviders, undefined);
  assert.equal('myAnimeListClientId' in (calls[0] ?? {}), false);
});

function rejectedClientId() {
  const calls: Array<{ provider: string; clientId?: string }> = [];
  const client = createCatalogCoordinator(backend((provider, _request, { myAnimeListClientId }) => {
    calls.push({ provider, clientId: myAnimeListClientId });
    if (provider === 'myanimelist' && myAnimeListClientId === 'Client_ID-1') throw new Error('rejected');
    return { provider, items: [], warnings: [] };
  }, officialAndJikan));
  return { client, calls };
}

test('a changed MyAnimeList Client ID clears its cooldown', async () => {
  const { client, calls } = rejectedClientId();
  await client.load({ kind: 'search', query: 'first' }, ['myanimelist', 'jikan'], 'Client_ID-1');
  await client.load({ kind: 'search', query: 'second' }, ['myanimelist', 'jikan'], 'Client_ID-1');
  await client.load({ kind: 'search', query: 'third' }, ['myanimelist', 'jikan'], 'Client_ID-2');
  assert.deepEqual(calls, [
    { provider: 'myanimelist', clientId: 'Client_ID-1' },
    { provider: 'jikan', clientId: undefined },
    { provider: 'jikan', clientId: undefined },
    { provider: 'myanimelist', clientId: 'Client_ID-2' }
  ]);
});

function pendingOfficial() {
  const started = Promise.withResolvers<void>();
  const first = Promise.withResolvers<CatalogProviderResponse>();
  let replacementCalls = 0;
  const client = createCatalogCoordinator(backend((provider, _request, args) => {
    if (args.myAnimeListClientId === 'Client_ID-1') {
      started.resolve();
      return first.promise;
    }
    replacementCalls += 1;
    return { provider, items: [], warnings: [] };
  }, [official]));
  return { client, started: started.promise, first, replacementCalls: () => replacementCalls };
}

test('a changed MyAnimeList Client ID does not dedupe with an older request', async () => {
  const { client, started, first: pending } = pendingOfficial();
  const request = { kind: 'search' as const, query: 'same query' };
  const first = client.load(request, ['myanimelist'], 'Client_ID-1');
  await started;
  const replacement = client.load(request, ['myanimelist'], 'Client_ID-2');
  assert.notEqual(first, replacement);
  await replacement;
  pending.resolve({ provider: 'myanimelist', items: [], warnings: [] });
  await first;
});

test('a late failure from an old Client ID cannot cool down its replacement', async () => {
  const { client, started, first: pending, replacementCalls } = pendingOfficial();
  const first = client.load(request, ['myanimelist'], 'Client_ID-1');
  const failed = assert.rejects(first, /old authentication failed/);
  await started;
  await client.load({ kind: 'search', query: 'replacement' }, ['myanimelist'], 'Client_ID-2');
  pending.reject(new Error('old authentication failed'));
  await failed;
  await client.load({ kind: 'search', query: 'another title' }, ['myanimelist'], 'Client_ID-2');
  assert.equal(replacementCalls(), 2);
});

test('recommendation request keys are sorted and cached without credentials', async () => {
  const registry: CatalogProvider[] = [
    { id: 'anilist', label: 'AniList', capabilities: ['recommendations'] }
  ];
  let calls = 0;
  const client = createCatalogCoordinator(backend((provider, request) => {
    calls += 1;
    assert.deepEqual(request, { kind: 'recommendations', ids: [2, 1] });
    return { provider, items, warnings: [] };
  }, registry));
  await client.load({ kind: 'recommendations', ids: [2, 1] });
  const cached = await client.load({ kind: 'recommendations', ids: [1, 2] });
  assert.equal(calls, 1);
  assert.equal(cached.provenance.cache, 'fresh');
});

test('invalid input is rejected before fetching the registry or contacting providers', async () => {
  const client = createCatalogCoordinator(async () => { throw new Error('must not be called'); });
  await assert.rejects(client.load({ kind: 'search', query: '\u0000unsafe' }), /Invalid catalog request/);
  await assert.rejects(client.load({ kind: 'season', season: 'SUMMER', year: 10 }), /Invalid catalog request/);
  await assert.rejects(client.load({ kind: 'recommendations', ids: [1, 1] }), /Invalid catalog request/);
  await assert.rejects(client.load({ kind: 'recommendations', ids: Array.from({ length: 11 }, (_, index) => index + 1) }), /Invalid catalog request/);
  assert.equal(normalizeCatalogProviders([...providers, providers[0]]), undefined);
});

test('stale search age is bounded and preview caches are isolated', async () => {
  const { storage } = await savedSearch();
  const options = { storage, now: () => initialTime + 31 * 24 * 60 * 60_000 };
  const expired = createCatalogCoordinator(backend(() => { throw new Error('offline'); }), options);
  await assert.rejects(expired.load(request), /offline/);
  const preview = createCatalogResultCache({ ...options, scope: 'preview' });
  assert.equal(preview.load('anilist', request, 90 * 24 * 60 * 60_000), undefined);
});

test('tampered requests and future timestamps cannot populate the result cache', () => {
  const storage = new MemoryStorage();
  const now = initialTime;
  storage.setItem('streamsplease.catalog-results.v1', JSON.stringify([
    { savedAt: now + 1, request, data: response() },
    { savedAt: now, request: { kind: 'search', query: {} }, data: response() }
  ]));
  const tampered = createCatalogResultCache({ storage, now: () => now });
  assert.equal(tampered.load('anilist', request, 1), undefined);
});

test('cache keeps working with unwritable storage and bounds retained queries', async () => {
  const cache = createCatalogResultCache({ storage: { getItem: () => null, setItem: () => { throw new Error('full'); } } });
  assert.doesNotThrow(() => cache.save(request, response()));
  assert.equal(cache.load('anilist', request, 60_000)?.data.items[0].id, 42);
  const storage = new MemoryStorage();
  let now = initialTime;
  const bounded = createCatalogResultCache({ storage, now: () => ++now });
  for (let i = 0; i < 60; i++) bounded.save({ kind: 'search', query: `title ${i}` }, response());
  assert.equal(JSON.parse(storage.getItem('streamsplease.catalog-results.v1')!).length, 48);
});

async function offlineSeason() {
  const storage = new MemoryStorage();
  const options = { storage, now: () => initialTime };
  const original = response('anilist', true);
  createCatalogResultCache(options).save(seasonRequest, original);
  const offline = createCatalogCoordinator(backend(() => { throw new Error('offline'); }), options);
  const fallback = await offline.load(seasonRequest);
  assert.equal(fallback.provenance.cache, 'stale');
  assert.deepEqual(fallback.data.items, items);
  return { options, original };
}

test('season cards cached before poster previews refresh once and remain available offline', async () => {
  const { options, original } = await offlineSeason();
  let requests = 0;
  const service = backend(() => {
    requests++;
    return { ...original, items: [{ ...items[0], description: 'First. Second.', genres: ['Drama'] }] };
  });
  const refreshed = await createCatalogCoordinator(service, options).load(seasonRequest);
  assert.equal(refreshed.provenance.cache, 'none');
  assert.equal(refreshed.data.items[0].description, 'First. Second.');
  const cached = await createCatalogCoordinator(service, options).load(seasonRequest);
  assert.equal(cached.provenance.cache, 'fresh');
  assert.deepEqual(cached.data.items[0].genres, ['Drama']);
  assert.equal(requests, 1);
});

test('legacy saved seasons remain usable without being re-dated', async () => {
  const storage = new MemoryStorage();
  storage.setItem('streamsplease.season-cache.v1', JSON.stringify({ entries: {
    'SUMMER:2026': { savedAt: initialTime, data: { season: 'SUMMER', year: 2026, shows: items } }
  } }));
  const client = createCatalogCoordinator(backend(() => { throw new Error('offline'); }), {
    storage, now: () => initialTime + 60 * 60_000
  });
  const result = await client.load(seasonRequest);
  assert.equal(result.provenance.fetchedAt, initialTime);
  assert.equal(result.provenance.cache, 'stale');
});

test('result cache migrates the legacy season key once and removes it', () => {
  const storage = new MemoryStorage();
  storage.setItem('streamsplease.season-cache.v1', JSON.stringify({ entries: {
    'SUMMER:2026': { savedAt: initialTime, data: { season: 'SUMMER', year: 2026, shows: items } }
  } }));
  const cache = createCatalogResultCache({ storage, now: () => initialTime + 1_000 });
  assert.equal(storage.getItem('streamsplease.season-cache.v1'), null);
  assert.equal(JSON.parse(storage.getItem('streamsplease.catalog-results.v1')!).length, 1);
  assert.equal(cache.load('anilist', seasonRequest, 60_000)?.savedAt, initialTime);
});

test('blocked storage reads during migration leave the catalog available in memory', () => {
  const storage = {
    getItem() { throw new Error('Access denied'); },
    setItem() { throw new Error('Access denied'); },
    removeItem() { throw new Error('Access denied'); }
  };
  const { load, save } = createCatalogResultCache({ storage, now: () => initialTime });
  const saved = save(request, response());
  assert.deepEqual(load('anilist', request, 1_000), saved);
});
