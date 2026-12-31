import assert from 'node:assert/strict';
import test from 'node:test';
import { createTorrentProviders, catalogPage, catalogPageId, mergeEpisodes } from '$lib/torrent/providers';
import { entryFromShow } from '$lib/library/metadata';
import { librarySection } from '$lib/library/selectors';
import { markSeriesWatched } from '$lib/library/watched';
import { syncLibraryShow } from '$lib/library/membership';
import type { CatalogMedia, EpisodeRelease } from '$lib/catalog/types';
import type { LibraryEntry } from '$lib/library/types';
import type { ConfiguredProvider, SearchRelease } from '$lib/torrent/types';
import { archiveProvider, indexProvider } from '../support/torrent-providers.ts';

type CatalogSources = Parameters<typeof createTorrentProviders>[0];
type MockSources = { -readonly [K in keyof CatalogSources]: CatalogSources[K] };

const media: CatalogMedia = {
  id: 123, title: { english: 'Example', romaji: 'Rei' }, episodes: 3, format: 'TV', status: 'FINISHED',
  description: 'First <br><br> Second'
};
const schedule = { title: 'Example', page: 'example', time: '', image_url: '', anilist_id: media.id };
const magnet = 'magnet:?xt=urn:btih:' + 'A'.repeat(32) + '&dn=Example';

function release(episode: string, url = magnet): EpisodeRelease {
  return { episode, show: 'Example', time: '', release_date: '', downloads: [{ magnet: url, res: '720', torrent: '' }] };
}

function item(episode: string): SearchRelease {
  return { title: 'Example - ' + episode + ' [1080p]', infoHash: 'b'.repeat(40), seeders: 2,
    magnet: 'magnet:?xt=urn:btih:' + 'b'.repeat(40),
    publishedAt: '', remake: false, trusted: true };
}

const archive = {
  slug: 'example', title: 'Example', episode_count: 3, synopsis: '', image_url: '', metadata_id: media.id,
  episode: { first: release('1'), second: release('02') }, batch: {}
};

function fixture(order: ConfiguredProvider[] = [archiveProvider, indexProvider], entries: LibraryEntry[] = []) {
  const calls: string[] = [];
  const sources: MockSources = {
    async loadSearch() { calls.push('search'); return { results: [media] }; },
    async loadMedia() { calls.push('media'); return media; },
    async loadTitle() { throw new Error('unexpected title'); },
    async loadIndex() { calls.push('index'); return { shows: [schedule] }; },
    async loadSchedule() { calls.push('schedule'); return { schedule: {}, tz: 'UTC' }; },
    async loadShow(slug) { calls.push('archive/' + slug); return archive; },
    async searchReleases(provider, query) { calls.push(provider + '/' + query); return [item('02'), item('03')]; }
  };
  return { calls, sources, providers: createTorrentProviders(sources, () => order, {
    library: () => entries, configured: () => [archiveProvider, indexProvider]
  }) };
}

test('episode priority follows preferences, preserves previous labels and skips invalid magnets', () => {
  const sources = {
    archive: [release('1'), release('02', 'invalid')], index: [release('01'), release('2'), release('03')]
  };
  const episodes = mergeEpisodes(['archive', 'index'], sources, ['01', '02']);
  assert.deepEqual(Object.values(episodes).map(({ episode, provider }) => [episode, provider]),
    [['01', 'archive'], ['02', 'index'], ['03', 'index']]);
  assert.equal(mergeEpisodes(['index', 'archive'], sources)['1'].provider, 'index');
  assert.equal(mergeEpisodes(['archive'], sources)['2'], undefined);
  assert.deepEqual(mergeEpisodes([], sources), {});
  assert.equal(sources.archive[0].episode, '1');
});

test('a provider refresh preserves manual completion when padded release labels become available', async () => {
  const entries = markSeriesWatched([], { ...archive, status: 'FINISHED', episode: {} }, schedule);
  const { providers } = fixture([archiveProvider], entries);
  const refreshed = await providers.refreshLibraryShow(entries[0], 'UTC');
  assert.ok(refreshed);
  const [entry] = syncLibraryShow(entries, refreshed, schedule);
  assert.deepEqual(entry.availableEpisodes, ['1', '2']);
  assert.deepEqual(entry.watchedEpisodes, ['1', '2', '3']);
  assert.equal(librarySection(entry), 'completed');
});

test('sequential show lookup only fills missing episodes and lets the user reverse the order', async () => {
  const first = fixture();
  const result = await first.providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(first.calls, ['archive/example', 'index/Example']);
  assert.deepEqual(Object.values(result.episode).map((episode) => episode.provider), ['archive', 'archive', 'index']);
  const reversed = fixture([indexProvider, archiveProvider]);
  const other = await reversed.providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(reversed.calls, ['media', 'index/Example', 'archive/example']);
  assert.deepEqual(Object.values(other.episode).map((episode) => episode.provider), ['archive', 'index', 'index']);
});

test('complete primary seasons skip the secondary provider, with individual releases before batches', async () => {
  const sp = fixture();
  sp.sources.loadShow = async () => ({ ...archive, batch: { all: release('01-03') } });
  const result = await sp.providers.loadShow('example', 'UTC', media.id);
  assert.equal(result.episode[3].downloads[0].batch, true);
  assert.equal(result.episode[1].downloads[0].batch, undefined);
  assert.deepEqual(sp.calls, []);
  const index = fixture([indexProvider, archiveProvider]);
  index.sources.searchReleases = async () => [item('01-03')];
  const season = await index.providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(index.calls, ['media']);
  assert.equal(season.episode[3].provider, 'index');
});

test('switches prevent disabled requests, including search, schedule, show and background refresh', async () => {
  const entry = entryFromShow(archive, schedule);
  const picks: ConfiguredProvider[] = [];
  const { providers, calls } = fixture(picks, [entry]);
  assert.deepEqual(providers.releaseSources(), []);
  assert.deepEqual((await providers.loadIndex()).shows, []);
  assert.deepEqual((await providers.loadSchedule('UTC')).schedule, {});
  assert.equal(await providers.refreshLibraryShow(entry, 'UTC'), undefined);
  assert.deepEqual((await providers.loadShow('example', 'UTC', media.id)).episode, {});
  assert.deepEqual(calls, ['media']);
});

test('provider switches take effect on the next lookup without rebuilding the catalog', async () => {
  const entry = entryFromShow(archive, schedule);
  const picks: ConfiguredProvider[] = [];
  const { providers, calls } = fixture(picks, [entry]);
  await providers.loadShow('example', 'UTC', media.id);
  picks.push(indexProvider);
  const result = await providers.loadShow('example', 'UTC', media.id);
  assert.equal(result.episode[3].provider, 'index');
  assert.deepEqual(calls, ['media', 'media', 'index/Example']);
  picks.splice(0, 1, archiveProvider);
  const primary = await providers.loadShow('example', 'UTC', media.id);
  assert.equal(primary.episode[3], undefined);
  assert.equal(calls.at(-1), 'archive/example');
});

test('a post-rating suggestion retains its details and identity if AniList is offline', async () => {
  const { providers, sources } = fixture([]);
  sources.loadMedia = async () => { throw new Error('offline'); };
  providers.rememberMedia({ ...media, idMal: 82 }, 'Jikan');
  const details = await providers.loadShow(catalogPage(media.id), 'UTC');
  assert.equal(details.title, 'Example');
  assert.equal(details.metadata_source, 'Jikan');
  assert.equal(details.metadata_id, media.id);
  assert.equal(details.mal_id, 82);
});

test('details from a release index rehydrate by AniList ID and reject conflicting identities', async () => {
  const slug = catalogPage(media.id);
  assert.equal(catalogPageId(slug), media.id);
  for (const bad of ['anilist-01', 'anilist-0', 'anilist-2147483648', 'example']) assert.equal(catalogPageId(bad), undefined);
  const { providers } = fixture([indexProvider]);
  const show = await providers.loadShow(slug, 'UTC');
  assert.equal(show.metadata_id, media.id);
  assert.equal(show.synopsis, 'First Second');
  assert.equal(show.slug, slug);
  assert.equal(show.episode[3].provider, 'index');
  await assert.rejects(providers.loadShow(slug, 'UTC', 999), /different AniList ID/);
});

test('a saved index-only series recovers its confirmed archive page after preferences change', async () => {
  const slug = catalogPage(media.id);
  const { providers } = fixture([indexProvider]);
  const show = await providers.loadShow(slug, 'UTC');
  const saved = entryFromShow(show, { ...schedule, page: slug });
  saved.watchedEpisodes = ['02'];
  const cold = fixture([archiveProvider, indexProvider], [saved]);
  const reopened = await cold.providers.loadShow(slug, 'UTC', media.id);
  assert.equal(reopened.slug, 'example');
  assert.equal(reopened.episode[2].provider, 'archive');
  assert.equal(reopened.episode[3].provider, 'index');
  assert.deepEqual(entryFromShow(reopened, schedule, undefined, saved).watchedEpisodes, ['02']);
});

test('a release index failure keeps archive releases and saved progress usable', async () => {
  const first = fixture();
  first.sources.searchReleases = async () => { throw new Error('Index offline'); };
  const partial = await first.providers.loadShow('example', 'UTC', media.id);
  assert.equal(partial.episode[1].provider, 'archive');
  assert.deepEqual(partial.providerWarnings, ['Index offline']);
  const saved = entryFromShow(archive, schedule);
  saved.availableEpisodes.push('03');
  saved.watchedEpisodes.push('03');
  const retained = entryFromShow(partial, schedule, undefined, saved);
  assert.deepEqual(retained.availableEpisodes, saved.availableEpisodes);
  assert.deepEqual(retained.watchedEpisodes, saved.watchedEpisodes);
});

test('saved metadata and romanized search recover when AniList and the archive fail', async () => {
  const second = fixture();
  await second.providers.loadSearch('Example');
  second.sources.loadMedia = async () => { throw new Error('AniList offline'); };
  second.sources.loadShow = async () => { throw new Error('archive offline'); };
  second.sources.searchReleases = async (_provider, term) => term === 'Rei' ? [{ ...item('02'), title: 'Rei - 02 [720p]' }] : [];
  const fallback = await second.providers.loadShow('example', 'UTC', media.id);
  assert.equal(fallback.episode[2].provider, 'index');
  assert.deepEqual(fallback.providerWarnings, ['archive offline']);
});

test('opening the library never submits a list of saved series to a release index or discards complementary releases', async () => {
  const entry = entryFromShow(archive, schedule);
  entry.availableEpisodes.push('03');
  const { calls, providers } = fixture();
  assert.equal(await providers.refreshLibraryShow(entry, 'UTC'), undefined);
  assert.equal(await providers.refreshLibraryShow({ ...entry, slug: catalogPage(media.id) }, 'UTC'), undefined);
  assert.deepEqual(calls, ['archive/example']);
});

test('a season listing can supply details and episode aliases even when the archive and AniList details are offline', async () => {
  const { sources, providers } = fixture();
  sources.loadIndex = async () => { throw new Error('Archive offline'); };
  sources.loadMedia = async () => { throw new Error('AniList offline'); };
  sources.searchReleases = async (_provider, term) => term === 'Rei' ? [{ ...item('02'), title: 'Rei - 02 [720p]' }] : [];
  const page = catalogPage(media.id);
  const show = await providers.loadShow(page, 'UTC', media.id, true, { media, source: 'Jikan' });
  assert.equal(show.metadata_source, 'Jikan');
  assert.equal(show.episode[2].provider, 'index');
  assert.equal(show.slug, page);
  await assert.rejects(providers.loadShow(page, 'UTC', media.id, true, { media: { ...media, id: 999 } }), /AniList offline/);
});

test('a full RSS page with gaps prompts a batch lookup for finished seasons', async () => {
  const { calls, sources, providers } = fixture([indexProvider]);
  const full = Array.from({ length: 75 }, () => item('03'));
  sources.searchReleases = async (_provider, term) => {
    calls.push(term);
    return term === 'Example batch' ? [item('01-03')] : full;
  };
  const complete = await providers.loadShow('example', 'UTC', media.id);
  assert.equal(Object.keys(complete.episode).length, 3);
  assert.deepEqual(calls, ['media', 'Example', 'Example batch']);
});

test('a failed batch lookup preserves available episodes from the original search', async () => {
  const { sources, providers } = fixture([indexProvider]);
  const full = Array.from({ length: 75 }, () => item('03'));
  sources.searchReleases = async (_provider, term) => {
    if (term === 'Example batch') throw new Error('Batch search unavailable');
    return full;
  };
  const partial = await providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(Object.keys(partial.episode), ['3']);
  assert.deepEqual(partial.providerWarnings, ['Batch search unavailable']);
});

function disableDuringPackSearch() {
  const enabled: ConfiguredProvider[] = [indexProvider];
  const { calls, sources, providers } = fixture(enabled);
  sources.searchReleases = async () => {
    enabled.pop();
    return [{ ...item('01-03'), torrentId: '321' }];
  };
  sources.loadPack = async () => {
    calls.push('pack');
    return [1, 2, 3];
  };
  return { calls, providers };
}

test('callbacks can be detached and recheck provider preferences before inspecting a pack', async () => {
  const { calls, providers } = disableDuringPackSearch();
  const { loadSearch, loadShow, releaseSources, loadIndex, loadSchedule } = providers;
  await loadSearch('Example');
  const show = await loadShow('example', 'UTC', media.id);
  assert.deepEqual(show.episode, {});
  assert.deepEqual(releaseSources(), []);
  assert.deepEqual(await loadIndex(), { shows: [] });
  assert.deepEqual(await loadSchedule('UTC'), { tz: 'UTC', schedule: {} });
  assert.deepEqual(calls, ['search', 'media']);
});
