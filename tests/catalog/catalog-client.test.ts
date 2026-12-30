import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalogClient } from '$lib/catalog/client';
import type { BackendCall } from '$lib/backend/invoke';
import type { AniListSeasonResponse, ArchiveIndex } from '$lib/catalog/types';
import { backend, officialAndJikan, searchProviders, type CatalogArguments } from './backend';
import type { CatalogProvider } from '$lib/catalog/providers';
import { MemoryStorage } from '../support/memory-storage.ts';

const providers: CatalogProvider[] = [{ id: 'anilist', label: 'AniList', capabilities: ['search', 'season'] }];
const indexResponse: ArchiveIndex = { shows: [{ title: 'Preview', page: 'preview' }] };
const seasonResponse: AniListSeasonResponse = {
  season: 'SUMMER',
  year: 2026,
  shows: [{ id: 1, title: { romaji: 'Preview' }, season: 'SUMMER', seasonYear: 2026 }]
};

function mediaClient(now = () => 0) {
  const calls: string[] = [];
  const client = createCatalogClient(async <T>(name: string, _args?: unknown): Promise<T> => {
    calls.push(name);
    if (name === 'catalog_media') return { id: 8, title: { romaji: 'Other' } } as T;
    assert.equal(name, 'provider_search');
    return [] as T;
  }, { cacheScope: 'preview', now });
  return { client, calls };
}

test('invalid searches and mismatched media identities never enter the cache', async () => {
  const { client, calls } = mediaClient();
  await assert.rejects(client.searchReleases('index', 'x'), /Invalid release/);
  await assert.rejects(client.loadMedia(0), /Invalid AniList/);
  assert.deepEqual(calls, []);
  await assert.rejects(client.loadMedia(7), /Invalid series details/);
  await assert.rejects(client.loadMedia(7), /Invalid series details/);
  assert.deepEqual(calls, ['catalog_media', 'catalog_media']);
});

test('equivalent release queries share the release cache for five minutes', async () => {
  let now = 0;
  const { client, calls } = mediaClient(() => now);
  const request = client.searchReleases('index', ' Preview ');
  assert.equal(request, client.searchReleases('index', 'preview'));
  await request;
  now += 299_999;
  await client.searchReleases('index', 'PREVIEW');
  assert.deepEqual(calls, ['provider_search']);
  now += 2;
  await client.searchReleases('index', 'preview');
  assert.deepEqual(calls, ['provider_search', 'provider_search']);
});

function packClient(hash: string) {
  let calls = 0;
  const client = createCatalogClient(async <T>(name: string, args?: unknown): Promise<T> => {
    calls++;
    assert.equal(name, 'provider_pack_episodes');
    assert.deepEqual(args, { provider: 'index', torrentId: '7', infoHash: hash });
    return (calls === 1 ? [1, '02'] : [12, 1, 3, 3]) as T;
  }, { cacheScope: 'preview' });
  return { client, callCount: () => calls };
}

test('torrent file lists validate IDs, share requests by hash and never cache malformed results', async () => {
  const hash = 'a'.repeat(40);
  const { client, callCount } = packClient(hash);
  await assert.rejects(client.loadPack('index', '', hash), /Invalid release/);
  await assert.rejects(client.loadPack('index', '7', 'bad'), /Invalid release/);
  assert.equal(callCount(), 0);
  await assert.rejects(client.loadPack('index', '7', hash), /invalid episode list/);
  const pending = client.loadPack('index', '7', hash);
  assert.equal(pending, client.loadPack('index', '7', hash));
  assert.deepEqual(await pending, [1, 3, 12]);
  assert.deepEqual(await client.loadPack('index', '8', hash), [1, 3, 12]);
  assert.equal(callCount(), 2);
});

function searchClient() {
  const status = { fail: false, calls: 0, now: Date.UTC(2026, 6, 1) };
  const call = backend((provider) => {
    status.calls += 1;
    if (status.fail) throw new Error('unavailable');
    return { provider, items: [], warnings: [] };
  }, providers);
  const client = createCatalogClient(call, { cacheScope: 'preview', now: () => status.now });
  return { client, status };
}

test('catalog client shares inflight searches and evicts rejected requests', async () => {
  const { client, status } = searchClient();
  assert.equal(client.loadSearch(' Preview '), client.loadSearch('preview'));
  await client.loadSearch('preview');
  assert.equal(status.calls, 1);

  status.fail = true;
  await assert.rejects(client.loadSearch('different'));
  status.fail = false;
  status.now += 60_001;
  await client.loadSearch('different');
  assert.equal(status.calls, 3);
});

test('catalog client reads the current provider order for each new catalog request', async () => {
  let order = ['anilist', 'jikan', 'kitsu'];
  const calls: string[] = [];
  const call = backend((provider) => {
    calls.push(provider);
    return { provider, items: [], warnings: [] };
  }, searchProviders);
  const client = createCatalogClient(call, { cacheScope: 'preview', providerOrder: () => order });
  await client.loadSearch('first');
  order = ['kitsu', 'jikan', 'anilist'];
  await client.loadSearch('second');
  assert.deepEqual(calls, ['anilist', 'kitsu']);
});

test('catalog client persists a shared network response only once', async () => {
  const storage = new MemoryStorage();
  const client = createCatalogClient(async <T>(): Promise<T> => indexResponse as T, {
    cacheScope: 'preview',
    storage,
    now: () => Date.UTC(2026, 6, 1)
  });

  await Promise.all([client.loadIndex('archive'), client.loadIndex('archive')]);
  assert.equal(storage.writes, 1);
});

function expiredIndex() {
  const storage = new MemoryStorage();
  const now = Date.UTC(2026, 6, 1);
  const key = 'streamsplease.provider-index.v2.preview';
  const savedAt = now - 2 * 24 * 60 * 60 * 1000;
  const stored = JSON.stringify({ archive: { savedAt, data: indexResponse } });
  storage.values.set(key, stored);
  return { storage, now, key, stored };
}

test('catalog client reloads an expired index', async () => {
  const { storage, now } = expiredIndex();
  let calls = 0;
  const reloadClient = createCatalogClient(async <T>(): Promise<T> => {
    calls += 1;
    return indexResponse as T;
  }, { cacheScope: 'preview', storage, now: () => now });

  await reloadClient.loadIndex('archive');
  assert.equal(calls, 1);
});

test('an offline refresh warns without renewing the saved timestamp', async () => {
  const { storage, now, key, stored } = expiredIndex();
  const staleClient = offlineClient(storage, now);

  const stale = await staleClient.loadIndex('archive');
  assert.match(stale.cacheWarning ?? '', /service offline/);
  assert.equal(storage.values.get(key), stored);
});

function offlineClient(storage: MemoryStorage, now: number) {
  return createCatalogClient(async () => {
    throw new Error('service offline');
  }, { cacheScope: 'preview', storage, now: () => now });
}

test('catalog client does not use season fallback older than ninety days', async () => {
  const storage = new MemoryStorage();
  const now = Date.UTC(2026, 9, 1);
  storage.values.set(
    'streamsplease.season-cache.v1.preview',
    JSON.stringify({
      entries: {
        'SUMMER:2026': { savedAt: now - 91 * 24 * 60 * 60 * 1000, data: seasonResponse }
      }
    })
  );
  const client = offlineClient(storage, now);
  await assert.rejects(client.loadSeason('SUMMER', 2026), /service offline/);
});

function showClient() {
  const calls: Array<Record<string, unknown> | undefined> = [];
  const client = createCatalogClient(async <T>(
    _name: string,
    args?: Record<string, unknown>
  ): Promise<T> => {
    calls.push(args);
    return { slug: 'preview', title: 'Preview', synopsis: '', image_url: '', episode: {}, batch: {} } as T;
  }, { cacheScope: 'preview' });
  return { client, calls };
}

test('catalog client separates provider-only and metadata show requests', async () => {
  const { client, calls } = showClient();
  await Promise.all([
    client.loadShow('preview', 'Europe/Amsterdam', 7, false),
    client.loadShow('preview', 'Europe/Amsterdam', 7, true)
  ]);

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.includeMetadata, false);
  assert.equal(calls[1]?.includeMetadata, true);
});

function recommendationClient() {
  const calls: CatalogArguments[] = [];
  const call = backend((provider, _request, args) => {
    calls.push(args);
    return {
      provider,
      items: [{ id: 7, title: { romaji: 'Recommendation' }, season: 'SUMMER', seasonYear: 2026 }],
      warnings: []
    };
  }, [{ id: 'anilist', label: 'AniList', capabilities: ['recommendations'] }]);
  const client = createCatalogClient(call, { cacheScope: 'preview' });
  return { client, calls };
}

test('catalog client normalizes recommendation seeds for cache keys and requests', async () => {
  const { client, calls } = recommendationClient();
  const first = client.loadRecommendations([7, 3, 7]);
  assert.equal(first, client.loadRecommendations([3, 7]));
  const response = await first;
  assert.equal(response.results[0]?.season, 'SUMMER');
  assert.deepEqual(calls[0]?.request, { kind: 'recommendations', ids: [3, 7] });
  assert.equal('myAnimeListClientId' in (calls[0] ?? {}), false);
});

test('catalog client rejects invalid recommendation seeds without contacting providers', async () => {
  let calls = 0;
  const client = createCatalogClient(async <T>(): Promise<T> => {
    calls += 1;
    return [] as T;
  }, { cacheScope: 'preview' });

  for (const ids of [[], [0], [1.5], Array.from({ length: 11 }, (_, index) => index + 1)]) {
    await assert.rejects(client.loadRecommendations(ids), /Invalid recommendation seeds/);
  }
  assert.equal(calls, 0);
});

function officialClient(myAnimeListClientId: () => string | undefined) {
  const calls: CatalogArguments[] = [];
  const call = backend((provider, _request, args) => {
    calls.push(args);
    return { provider, items: [], warnings: [] };
  }, officialAndJikan);
  const client = createCatalogClient(call, {
    cacheScope: 'preview',
    providerOrder: () => ['myanimelist', 'jikan'],
    myAnimeListClientId
  });
  return { client, calls };
}

test('unconfigured MyAnimeList is skipped and only official requests receive the ID', async () => {
  let myAnimeListClientId: string | undefined;
  const { client, calls } = officialClient(() => myAnimeListClientId);
  await client.loadSearch('without id');
  assert.equal(calls[0]?.provider, 'jikan');
  assert.equal('myAnimeListClientId' in (calls[0] ?? {}), false);

  myAnimeListClientId = 'Client_ID-42';
  await client.loadSearch('with id');
  assert.equal(calls[1]?.provider, 'myanimelist');
  assert.equal(calls[1]?.myAnimeListClientId, 'Client_ID-42');
  assert.equal(JSON.stringify(client), '{}');
});

function synchronousFailure(active: { current: number; highest: number }): BackendCall {
  return <T>(name: string, _args?: unknown): Promise<T> => {
    if (name === 'catalog_providers') return Promise.resolve(providers as T);
    if (name === 'catalog_request') throw new Error('synchronous failure');
    active.current += 1;
    active.highest = Math.max(active.highest, active.current);
    return new Promise<T>((resolve) => {
      setTimeout(() => {
        active.current -= 1;
        resolve({ tz: 'UTC', schedule: {} } as T);
      }, 5);
    });
  };
}

test('catalog client limits concurrent catalog calls and releases synchronous failures', async () => {
  const active = { current: 0, highest: 0 };
  const call = synchronousFailure(active);
  const client = createCatalogClient(call, { cacheScope: 'preview', maxConcurrentRequests: 1 });

  const rejected = client.loadSearch('preview');
  const scheduled = client.loadSchedule('archive', 'UTC');
  await assert.rejects(rejected, /synchronous failure/);
  await scheduled;
  assert.equal(active.highest, 1);
});

function pendingReleaseClient() {
  const held = Promise.withResolvers<void>();
  const calls: string[] = [];
  const client = createCatalogClient(async <T>(name: string, _args?: unknown): Promise<T> => {
    calls.push(name);
    if (name === 'provider_index') return indexResponse as T;
    await held.promise;
    return [] as T;
  }, { cacheScope: 'preview', maxEntries: 1 });
  return { client, calls, release: held.resolve };
}

test('detached loaders keep active requests even when the completed cache is full', async () => {
  const { client, calls, release } = pendingReleaseClient();
  const { searchReleases, loadIndex } = client;
  const search = searchReleases('index', 'Example');
  assert.deepEqual(await loadIndex('archive'), indexResponse);
  assert.equal(searchReleases('index', ' example '), search);
  release();
  assert.deepEqual(await search, []);
  assert.deepEqual(calls, ['provider_search', 'provider_index']);
});

function countingIndexClient() {
  const calls: string[] = [];
  const client = createCatalogClient(async <T>(name: string, args?: unknown): Promise<T> => {
    const { provider } = args as { provider: string };
    calls.push(`${name}/${provider}`);
    return (name === 'provider_index' ? { shows: [{ title: provider, page: `${provider}-show` }] } : []) as T;
  }, { cacheScope: 'preview', storage: new MemoryStorage() });
  return { client, calls };
}

test('indexes stay separate per provider and a changed configuration clears every provider cache', async () => {
  const { client, calls } = countingIndexClient();
  const load = async () => {
    assert.equal((await client.loadIndex('one')).shows[0].page, 'one-show');
    assert.equal((await client.loadIndex('two')).shows[0].page, 'two-show');
    await client.searchReleases('index', 'Example');
  };
  await load();
  await load();
  assert.deepEqual(calls, ['provider_index/one', 'provider_index/two', 'provider_search/index']);
  client.clearProviders();
  await load();
  assert.equal(calls.length, 6);
});

test('a saved index is only used with the configuration it came from', async () => {
  const storage = new MemoryStorage();
  let calls = 0;
  const call = async <T>(): Promise<T> => {
    calls += 1;
    return indexResponse as T;
  };
  const start = (updatedAt: number) => createCatalogClient(call, { cacheScope: 'preview', storage, configuredAt: () => updatedAt });
  await start(1).loadIndex('archive');
  await start(1).loadIndex('archive');
  assert.equal(calls, 1);
  await start(2).loadIndex('archive');
  assert.equal(calls, 2);
});
