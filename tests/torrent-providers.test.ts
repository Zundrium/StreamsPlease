import assert from 'node:assert/strict';
import test from 'node:test';
import { createTorrentProviders, catalogPage, catalogPageId, mergeEpisodes } from '../src/lib/torrent/providers.ts';
import { entryFromShow, librarySection, markSeriesWatched, syncLibraryShow } from '../src/lib/library.ts';
import type { CatalogMedia, LibraryEntry, NyaaRelease, SubsPleaseRelease, TorrentProviderId } from '../src/lib/types.ts';

const media: CatalogMedia = {
  id: 123, title: { english: 'Example', romaji: 'Rei' }, episodes: 3, format: 'TV', status: 'FINISHED',
  description: 'First <br><br> Second'
};
const schedule = { title: 'Example', page: 'example', time: '', image_url: '', anilist_id: media.id };
const magnet = 'magnet:?xt=urn:btih:' + 'A'.repeat(32) + '&dn=Example';

function release(episode: string, url = magnet): SubsPleaseRelease {
  return { episode, show: 'Example', time: '', release_date: '', downloads: [{ magnet: url, res: '720', torrent: '' }] };
}

function item(episode: string): NyaaRelease {
  return { title: 'Example - ' + episode + ' [1080p]', infoHash: 'b'.repeat(40), seeders: 2,
    publishedAt: '', remake: false, trusted: true };
}

const archive = {
  slug: 'example', title: 'Example', episode_count: 3, synopsis: '', image_url: '', metadata_id: media.id,
  episode: { first: release('1'), second: release('02') }, batch: {}
};

function fixture(order: TorrentProviderId[] = ['subsplease', 'nyaa'], entries: LibraryEntry[] = []) {
  const calls: string[] = [];
  const sources: Parameters<typeof createTorrentProviders>[0] = {
    async loadSearch() { calls.push('search'); return { results: [media] }; },
    async loadMedia() { calls.push('media'); return media; },
    async loadIndex() { calls.push('index'); return { shows: [schedule] }; },
    async loadSchedule() { calls.push('schedule'); return { schedule: {}, tz: 'UTC' }; },
    async loadShow(slug) { calls.push('subsplease/' + slug); return archive; },
    async loadNyaa(query) { calls.push('nyaa/' + query); return [item('02'), item('03')]; }
  };
  return { calls, sources, providers: createTorrentProviders(sources, () => order, () => entries) };
}

test('episode priority follows preferences, preserves previous labels and skips invalid magnets', () => {
  const sources = {
    subsplease: [release('1'), release('02', 'invalid')], nyaa: [release('01'), release('2'), release('03')]
  };
  const episodes = mergeEpisodes(['subsplease', 'nyaa'], sources, ['01', '02']);
  assert.deepEqual(Object.values(episodes).map(({ episode, provider }) => [episode, provider]),
    [['01', 'subsplease'], ['02', 'nyaa'], ['03', 'nyaa']]);
  assert.equal(mergeEpisodes(['nyaa', 'subsplease'], sources)['1'].provider, 'nyaa');
  assert.equal(mergeEpisodes(['subsplease'], sources)['2'], undefined);
  assert.deepEqual(mergeEpisodes([], sources), {});
  assert.equal(sources.subsplease[0].episode, '1');
});

test('a provider refresh preserves manual completion when padded release labels become available', async () => {
  const entries = markSeriesWatched([], { ...archive, status: 'FINISHED', episode: {} }, schedule);
  const { providers } = fixture(['subsplease'], entries);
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
  assert.deepEqual(first.calls, ['subsplease/example', 'nyaa/Example']);
  assert.deepEqual(Object.values(result.episode).map((episode) => episode.provider), ['subsplease', 'subsplease', 'nyaa']);
  const reversed = fixture(['nyaa', 'subsplease']);
  const other = await reversed.providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(reversed.calls, ['media', 'nyaa/Example', 'subsplease/example']);
  assert.deepEqual(Object.values(other.episode).map((episode) => episode.provider), ['subsplease', 'nyaa', 'nyaa']);
});

test('complete primary seasons skip the secondary provider, with individual releases before batches', async () => {
  const sp = fixture();
  sp.sources.loadShow = async () => ({ ...archive, batch: { all: release('01-03') } });
  const result = await sp.providers.loadShow('example', 'UTC', media.id);
  assert.equal(result.episode[3].downloads[0].batch, true);
  assert.equal(result.episode[1].downloads[0].batch, undefined);
  assert.deepEqual(sp.calls, []);
  const nyaa = fixture(['nyaa', 'subsplease']);
  nyaa.sources.loadNyaa = async () => [item('01-03')];
  const season = await nyaa.providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(nyaa.calls, ['media']);
  assert.equal(season.episode[3].provider, 'nyaa');
});

test('switches prevent disabled requests, including search, schedule, show and background refresh', async () => {
  const entry = entryFromShow(archive, schedule);
  const picks: TorrentProviderId[] = [];
  const { providers, calls } = fixture(picks, [entry]);
  assert.deepEqual(await providers.loadNyaa('Example'), []);
  assert.deepEqual((await providers.loadIndex()).shows, []);
  assert.deepEqual((await providers.loadSchedule('UTC')).schedule, {});
  assert.equal(await providers.refreshLibraryShow(entry, 'UTC'), undefined);
  assert.deepEqual((await providers.loadShow('example', 'UTC', media.id)).episode, {});
  assert.deepEqual(calls, ['media']);
  picks.push('nyaa');
  const result = await providers.loadShow('example', 'UTC', media.id);
  assert.equal(result.episode[3].provider, 'nyaa');
  assert.deepEqual(calls, ['media', 'media', 'nyaa/Example']);
  picks.splice(0, 1, 'subsplease');
  const primary = await providers.loadShow('example', 'UTC', media.id);
  assert.equal(primary.episode[3], undefined);
  assert.equal(calls.at(-1), 'subsplease/example');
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

test('Nyaa-only details rehydrate by AniList ID and recover a confirmed archive page after preferences change', async () => {
  const slug = catalogPage(media.id);
  assert.equal(catalogPageId(slug), media.id);
  for (const bad of ['anilist-01', 'anilist-0', 'anilist-2147483648', 'example']) assert.equal(catalogPageId(bad), undefined);
  const { providers } = fixture(['nyaa']);
  const show = await providers.loadShow(slug, 'UTC');
  assert.equal(show.metadata_id, media.id);
  assert.equal(show.synopsis, 'First Second');
  assert.equal(show.slug, slug);
  assert.equal(show.episode[3].provider, 'nyaa');
  await assert.rejects(providers.loadShow(slug, 'UTC', 999), /different AniList ID/);
  const saved = entryFromShow(show, { ...schedule, page: slug });
  saved.watchedEpisodes = ['02'];
  const cold = fixture(['subsplease', 'nyaa'], [saved]);
  const reopened = await cold.providers.loadShow(slug, 'UTC', media.id);
  assert.equal(reopened.slug, 'example');
  assert.equal(reopened.episode[2].provider, 'subsplease');
  assert.equal(reopened.episode[3].provider, 'nyaa');
  assert.deepEqual(entryFromShow(reopened, schedule, undefined, saved).watchedEpisodes, ['02']);
});

test('provider failures keep other releases usable, including saved metadata and romanized fallback', async () => {
  const first = fixture();
  first.sources.loadNyaa = async () => { throw new Error('Nyaa.si offline'); };
  const partial = await first.providers.loadShow('example', 'UTC', media.id);
  assert.equal(partial.episode[1].provider, 'subsplease');
  assert.deepEqual(partial.providerWarnings, ['Nyaa.si offline']);
  const saved = entryFromShow(archive, schedule);
  saved.availableEpisodes.push('03');
  saved.watchedEpisodes.push('03');
  const retained = entryFromShow(partial, schedule, undefined, saved);
  assert.deepEqual(retained.availableEpisodes, saved.availableEpisodes);
  assert.deepEqual(retained.watchedEpisodes, saved.watchedEpisodes);
  const second = fixture();
  await second.providers.loadSearch('Example');
  second.sources.loadMedia = async () => { throw new Error('AniList offline'); };
  second.sources.loadShow = async () => { throw new Error('archive offline'); };
  second.sources.loadNyaa = async (term) => term === 'Rei' ? [{ ...item('02'), title: 'Rei - 02 [720p]' }] : [];
  const fallback = await second.providers.loadShow('example', 'UTC', media.id);
  assert.equal(fallback.episode[2].provider, 'nyaa');
  assert.deepEqual(fallback.providerWarnings, ['archive offline']);
});

test('opening the library never submits a list of saved series to Nyaa or discards complementary releases', async () => {
  const entry = entryFromShow(archive, schedule);
  entry.availableEpisodes.push('03');
  const { calls, providers } = fixture();
  assert.equal(await providers.refreshLibraryShow(entry, 'UTC'), undefined);
  assert.equal(await providers.refreshLibraryShow({ ...entry, slug: catalogPage(media.id) }, 'UTC'), undefined);
  assert.deepEqual(calls, ['subsplease/example']);
});

test('a season listing can supply details and episode aliases even when the archive and AniList details are offline', async () => {
  const { sources, providers } = fixture();
  sources.loadIndex = async () => { throw new Error('Archive offline'); };
  sources.loadMedia = async () => { throw new Error('AniList offline'); };
  sources.loadNyaa = async (term) => term === 'Rei' ? [{ ...item('02'), title: 'Rei - 02 [720p]' }] : [];
  const page = catalogPage(media.id);
  const show = await providers.loadShow(page, 'UTC', media.id, true, { media, source: 'Jikan' });
  assert.equal(show.metadata_source, 'Jikan');
  assert.equal(show.episode[2].provider, 'nyaa');
  assert.equal(show.slug, page);
  await assert.rejects(providers.loadShow(page, 'UTC', media.id, true, { media: { ...media, id: 999 } }), /AniList offline/);
});

test('a full RSS page with gaps prompts a batch lookup for finished seasons and preserves partial results on failure', async () => {
  const { calls, sources, providers } = fixture(['nyaa']);
  const full = Array.from({ length: 75 }, () => item('03'));
  sources.loadNyaa = async (term) => {
    calls.push(term);
    return term === 'Example batch' ? [item('01-03')] : full;
  };
  const complete = await providers.loadShow('example', 'UTC', media.id);
  assert.equal(Object.keys(complete.episode).length, 3);
  assert.deepEqual(calls, ['media', 'Example', 'Example batch']);
  sources.loadNyaa = async (term) => {
    if (term === 'Example batch') throw new Error('Batch search unavailable');
    return full;
  };
  const partial = await providers.loadShow('example', 'UTC', media.id);
  assert.deepEqual(Object.keys(partial.episode), ['3']);
  assert.deepEqual(partial.providerWarnings, ['Batch search unavailable']);
});
