import assert from 'node:assert/strict';
import test from 'node:test';
import type { ShowDetails } from '$lib/catalog/types';
import { entryFromShow } from '$lib/library/metadata';
import { ProviderConfigStore } from '$lib/torrent/provider-config.svelte';
import { createTorrentProviders } from '$lib/torrent/providers';
import type { ConfiguredProvider, ProviderConfig } from '$lib/torrent/types';
import type { BackendCall } from '$lib/backend/invoke';
import { archiveProvider, indexProvider, provider, providerConfig } from '../support/torrent-providers.ts';

const second = provider('second', { capabilities: ['archive', 'schedule'], pagePrefix: 'second--' });
const spare = provider('spare', { capabilities: ['search'] });
const mixed = provider('mixed', { capabilities: ['archive', 'search'], pagePrefix: 'mixed--' });

function show(slug: string, episode: string): ShowDetails {
  const magnet = 'magnet:?xt=urn:btih:' + 'a'.repeat(40);
  return {
    slug, title: 'Example', synopsis: '', image_url: '', episode_count: 3, batch: {},
    episode: { [episode]: { episode, show: 'Example', time: '', release_date: '', downloads: [{ magnet, res: '720', torrent: '' }] } }
  };
}

const pages: Record<string, ShowDetails> = {
  example: show('example', '01'), 'second--example': show('second--example', '02'), 'mixed--example': show('mixed--example', '01')
};

function archivePage(id: string): string {
  return id === 'archive' ? 'example' : `${id}--example`;
}

const found = {
  title: 'Example - 03 [1080p]', infoHash: 'b'.repeat(40), magnet: 'magnet:?xt=urn:btih:' + 'b'.repeat(40),
  seeders: 1, publishedAt: '', trusted: false, remake: false
};

function week(id: string) {
  return { tz: 'UTC', schedule: { Monday: [{ title: 'Example', page: archivePage(id), image_url: '', time: '10:00' }] } };
}

function client(calls: string[], failing: string[]) {
  const run = <T>(command: string, id: string, value: T): T => {
    calls.push(`${command}/${id}`);
    if (failing.includes(id)) throw new Error(`${id} offline`);
    return value;
  };
  return {
    loadSearch: async () => ({ results: [] }),
    loadMedia: async (id: number) => ({ id, title: { romaji: 'Example' }, episodes: 3 }),
    loadIndex: async (id: string) => run('index', id, { shows: [{ title: 'Example', page: archivePage(id) }] }),
    loadSchedule: async (id: string) => run('schedule', id, week(id)),
    loadShow: async (page: string) => run('show', page, pages[page]),
    searchReleases: async (id: string) => run('search', id, [found])
  };
}

function fixture(enabled: ConfiguredProvider[], { configured = enabled, failing = [] as string[] } = {}) {
  const calls: string[] = [];
  const loadTitle = async () => { throw new Error('unexpected title'); };
  return { calls, providers: createTorrentProviders({ ...client(calls, failing), loadTitle }, () => enabled, { configured: () => configured }) };
}

function sources(details: ShowDetails) {
  return Object.values(details.episode).map(({ episode, provider: id }) => [episode, id]);
}

test('without configured providers the catalog works and no provider is contacted', async () => {
  const { calls, providers } = fixture([]);
  assert.deepEqual(await providers.loadIndex(), { shows: [] });
  assert.deepEqual(await providers.loadSchedule('UTC'), { tz: 'UTC', schedule: {} });
  assert.deepEqual(providers.releaseSources(), []);
  const details = await providers.loadShow('anilist-5', 'UTC');
  assert.equal(details.title, 'Example');
  assert.deepEqual(details.providerWarnings, []);
  const entry = entryFromShow(pages.example, { title: 'Example', page: 'example', image_url: '', time: '' });
  assert.equal(await providers.refreshLibraryShow(entry, 'UTC'), undefined);
  assert.deepEqual(calls, []);
});

test('indexes and schedules merge in priority order and keep the archives that respond', async () => {
  const both = fixture([second, archiveProvider, indexProvider]);
  assert.deepEqual((await both.providers.loadIndex()).shows.map(({ page, provider: id }) => [page, id]),
    [['second--example', 'second'], ['example', 'archive']]);
  assert.deepEqual((await both.providers.loadSchedule('UTC')).schedule.Monday?.map(({ provider: id }) => id), ['second', 'archive']);
  const partial = fixture([second, archiveProvider], { failing: ['second'] });
  const index = await partial.providers.loadIndex();
  assert.deepEqual(index.shows.map(({ page }) => page), ['example']);
  assert.match(index.cacheWarning ?? '', /Example second: second offline/);
  const offline = fixture([second, archiveProvider], { failing: ['second', 'archive'] });
  await assert.rejects(offline.providers.loadIndex(), /second offline/);
});

test('every configured provider fills missing episodes in the chosen order', async () => {
  const { calls, providers } = fixture([archiveProvider, second, spare, indexProvider]);
  const details = await providers.loadShow('example', 'UTC');
  assert.deepEqual(sources(details), [['01', 'archive'], ['02', 'second'], ['03', 'spare']]);
  assert.equal(details.slug, 'example');
  assert.equal(details.provider, 'archive');
  assert.deepEqual(calls, ['show/example', 'index/second', 'show/second--example', 'search/spare']);
});

test('one provider can offer an archive and release search, and failures warn per provider', async () => {
  const one = fixture([mixed]);
  assert.deepEqual(sources(await one.providers.loadShow('mixed--example', 'UTC')), [['01', 'mixed'], ['03', 'mixed']]);
  assert.deepEqual(one.calls, ['show/mixed--example', 'search/mixed']);
  const broken = fixture([archiveProvider, spare, indexProvider], { failing: ['spare', 'index'] });
  assert.deepEqual((await broken.providers.loadShow('example', 'UTC')).providerWarnings, ['spare offline', 'index offline']);
});

test('a page only belongs to the archive with the longest prefix, also when that archive is off', async () => {
  const off = fixture([archiveProvider], { configured: [archiveProvider, second] });
  await assert.rejects(off.providers.loadShow('second--example', 'UTC'), /No series details/);
  const entry = entryFromShow(pages['second--example'], { title: 'Example', page: 'second--example', image_url: '', time: '' });
  assert.equal(await off.providers.refreshLibraryShow(entry, 'UTC'), undefined);
  assert.equal(off.calls.includes('show/second--example'), false);
  const on = fixture([archiveProvider, second]);
  assert.equal((await on.providers.refreshLibraryShow(entry, 'UTC'))?.provider, 'second');
  assert.deepEqual(on.calls, ['show/second--example']);
});

function configStore(initial: ProviderConfig | null) {
  const state = { config: initial, changes: 0, announce: () => {} };
  const call = (async (name: string) => {
    if (name === 'provider_config_remove') state.config = null;
    if (name === 'provider_config_set') state.config = providerConfig([second]);
    return state.config;
  }) as BackendCall;
  const store = new ProviderConfigStore(() => { state.changes += 1; }, call, async (receive) => {
    state.announce = receive;
    return () => {};
  });
  return { state, store };
}

async function announce(state: ReturnType<typeof configStore>['state'], fields: Partial<ProviderConfig>) {
  state.config = providerConfig([archiveProvider], fields);
  state.announce();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('only a changed configuration clears caches, while a failed refresh just reports its error', async () => {
  const { state, store } = configStore(providerConfig([archiveProvider]));
  store.connect();
  await store.ready();
  assert.equal(store.label('archive'), archiveProvider.label);
  assert.equal(state.changes, 0);
  await announce(state, { error: 'Refresh failed' });
  assert.equal(store.error, 'Refresh failed');
  assert.deepEqual([state.changes, store.revision], [0, 0]);
  await announce(state, { updatedAt: 2 });
  assert.deepEqual([state.changes, store.revision], [1, 0]);
});

test('replacing and removing the configuration also renews the open pages', async () => {
  const { state, store } = configStore(providerConfig([archiveProvider]));
  store.connect();
  await store.ready();
  await store.set('https://example.com/other.json');
  assert.deepEqual(store.providers, [second]);
  await store.remove();
  assert.equal(store.config, null);
  assert.deepEqual([state.changes, store.revision], [2, 2]);
});

function answering(answers: (ProviderConfig | null | Error)[]): BackendCall {
  return (async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  }) as BackendCall;
}

test('choosing a file replaces the configuration while cancelling or a bad file keeps it', async () => {
  let changes = 0;
  const call = answering([providerConfig([archiveProvider]), null, new Error('Not valid JSON.'), providerConfig([second], { url: undefined, file: 'a.json' })]);
  const store = new ProviderConfigStore(() => { changes += 1; }, call, async () => () => {});
  await store.load();
  assert.equal(await store.choose(), false);
  await assert.rejects(store.choose(), /Not valid JSON/);
  assert.deepEqual([store.providers, store.busy, changes], [[archiveProvider], false, 0]);
  assert.equal(await store.choose(), true);
  assert.deepEqual([store.config?.file, store.revision, changes], ['a.json', 1, 1]);
});

test('waiting catalog loads continue when the configuration cannot be read', async () => {
  const store = new ProviderConfigStore(() => {}, (async () => { throw new Error('Unreadable'); }) as BackendCall, async () => () => {});
  store.connect();
  await store.ready();
  assert.equal(store.error, 'Unreadable');
  assert.deepEqual(store.providers, []);
});
