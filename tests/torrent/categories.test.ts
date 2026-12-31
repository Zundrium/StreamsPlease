import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogMedia } from '$lib/catalog/types';
import { matchLibrarySeries } from '$lib/library/identity';
import { entryFromShow } from '$lib/library/metadata';
import { createTorrentProviders } from '$lib/torrent/providers';
import { releaseEpisodes } from '$lib/torrent/release-search';
import type { SearchRelease } from '$lib/torrent/types';
import { archiveProvider, indexProvider, provider } from '../support/torrent-providers.ts';

const page = 'imdb-tt0903747-s2';
const season: CatalogMedia = {
  id: 903747, page, title: { english: 'Example Season 2', romaji: 'Example S02' }, episodes: 2, format: 'TV', status: 'FINISHED'
};
const titles = provider('titles', { category: 'general' });
const films = provider('films', { category: 'general', capabilities: ['archive'], pagePrefix: 'films--' });

function release(title: string): SearchRelease {
  const infoHash = 'c'.repeat(40);
  return { title, infoHash, magnet: `magnet:?xt=urn:btih:${infoHash}`, seeders: 1, publishedAt: '', trusted: false, remake: false };
}

function fixture(enabled = [archiveProvider, indexProvider, titles, films]) {
  const calls: string[] = [];
  const log = <T>(name: string, value: T) => { calls.push(name); return value; };
  const providers = createTorrentProviders({
    loadSearch: async () => ({ results: [] }),
    loadMedia: async (id) => log('anilist', { id, title: { romaji: 'Example' }, episodes: 2 }),
    loadTitle: async () => log('title', season),
    loadIndex: async (id) => log(`index/${id}`, { shows: [] }),
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    loadShow: async () => { throw new Error('unexpected archive'); },
    searchReleases: async (id) => log(`search/${id}`, [release('Example.S01E01.1080p.WEB'), release('Example.S02E01.1080p.WEB')])
  }, () => enabled);
  return { calls, providers };
}

test('a series only asks general providers and an anime only asks anime providers', async () => {
  const general = fixture();
  const show = await general.providers.loadShow(page, 'UTC');
  assert.deepEqual(new Set(general.calls), new Set(['title', 'search/titles', 'index/films']));
  assert.deepEqual(Object.values(show.episode).map(({ episode, provider: id }) => [episode, id]), [['01', 'titles']]);
  const anime = fixture();
  await anime.providers.loadShow('anilist-5', 'UTC');
  assert.deepEqual(new Set(anime.calls), new Set(['anilist', 'index/archive', 'search/index']));
});

test('search and archive lists follow the category and default to anime', async () => {
  const { calls, providers } = fixture();
  assert.deepEqual(providers.releaseSources().map(({ id }) => id), ['index']);
  assert.deepEqual(providers.releaseSources('general').map(({ id }) => id), ['titles']);
  await providers.loadIndex();
  await providers.loadIndex('general');
  assert.deepEqual(calls, ['index/archive', 'index/films']);
});

test('a title is saved by its page and never matches an anime with the same number', async () => {
  const show = await fixture().providers.loadShow(page, 'UTC');
  assert.deepEqual([show.slug, show.metadata_id, show.metadata_source], [page, undefined, 'Cinemeta']);
  const entry = entryFromShow(show, { title: 'Example', page, image_url: '', time: '' });
  assert.equal(entry.anilistId, undefined);
  assert.equal(matchLibrarySeries([entry], season.id, 'anilist-903747').entry, undefined);
  assert.equal(matchLibrarySeries([entry], undefined, page).entry, entry);
});

test('a film is found with its year in any common notation and rejects other years', () => {
  const film = { title: 'Example 2049', aliases: ['Example 2049 2017'], episodes: 1, format: 'MOVIE', year: 2017, status: 'FINISHED' };
  const found = (title: string) => releaseEpisodes(film, [release(title)]).length;
  for (const title of ['Example 2049 2017 1080p BluRay', 'Example.2049.2017.1080p.BluRay.x264', 'Example 2049 (2017) [1080p]']) {
    assert.equal(found(title), 1, title);
  }
  for (const title of ['Example 2049 1982 1080p', 'Example 2049 (1982) [1080p]', 'Other 2017 1080p', 'Example 2049 2017 S01E01 1080p']) {
    assert.equal(found(title), 0, title);
  }
});
