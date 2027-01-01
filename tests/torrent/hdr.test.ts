import assert from 'node:assert/strict';
import test from 'node:test';
import { playbackSource } from '$lib/catalog/media';
import type { CatalogMedia } from '$lib/catalog/types';
import { quickPlayRequest, standardRelease } from '$lib/player/episodes/playback-request';
import { hdrFormat, type HdrFormat } from '$lib/player/hdr';
import { createTorrentProviders } from '$lib/torrent/providers';
import { generalArchive, generalSearch } from '$lib/torrent/releases/general';
import type { SearchRelease } from '$lib/torrent/types';
import { indexProvider, provider } from '../support/torrent-providers.ts';

const page = 'imdb-tt1234567';
const film: CatalogMedia = {
  id: 1234567, page, title: { english: 'Example' }, episodes: 1, seasonYear: 2020, format: 'MOVIE', status: 'FINISHED'
};
const primary = provider('films', { category: 'general' });
const spare = provider('more', { category: 'general' });
const series = { slug: page, title: 'Example', imageUrl: '' };
type Search = (id: string, query: string) => Promise<SearchRelease[]>;

function release(hash: string, quality: string, seeders = 1): SearchRelease {
  const infoHash = hash.repeat(40);
  return {
    title: 'Example.2020.' + quality, infoHash, magnet: 'magnet:?xt=urn:btih:' + infoHash,
    publishedAt: '', remake: false, trusted: false, seeders
  };
}

const hdr = release('a', '2160p.HDR10.HEVC');
const standard = release('b', '1080p.WEB', 40);

function fixture(searchReleases: Search, formats: HdrFormat[] = ['hdr10'], providers = [primary], media = film) {
  const calls: string[] = [];
  const sources = createTorrentProviders({
    loadTitle: async () => media,
    loadMedia: async () => media,
    loadSearch: async () => ({ results: [media] }),
    loadIndex: async () => ({ shows: [] }),
    loadSchedule: async () => ({ tz: 'UTC', schedule: {} }),
    loadShow: async () => { throw new Error('unexpected archive'); },
    searchReleases: async (id, term) => { calls.push(id + '/' + term); return searchReleases(id, term); }
  }, () => providers, { hdrFormats: async () => { calls.push('display'); return formats; } });
  return { calls, sources, show: () => sources.loadShow(media.page ?? page, 'UTC') };
}

test('only explicit HDR labels count, with a compatible base layer preferred over Dolby Vision', () => {
  for (const suffix of ['HDR', 'hdr10', 'HDR10+', 'HDR10Plus', 'DV.HDR10', 'DoVi_HDR', 'HDR-10']) {
    assert.equal(hdrFormat('Film.2160p.' + suffix + '.mkv'), 'hdr10', suffix);
  }
  for (const suffix of ['HDriP', 'HDRip', 'UHD', '10bit', '10-bit', 'HEVC', 'x265', 'DVDRip', 'HDR.to.SDR']) {
    assert.equal(hdrFormat('Film.2160p.' + suffix + '.mkv'), undefined, suffix);
  }
  for (const suffix of ['DV', 'Dolby.Vision', 'DOVI']) assert.equal(hdrFormat(suffix), 'dolbyVision');
  assert.equal(hdrFormat('Film.1080p.HLG'), 'hlg');
});

test('general lookup searches HDR first and keeps a more popular standard copy for the same film', async () => {
  const { calls, show } = fixture(async (_, term) => term.endsWith(' HDR') ? [hdr] : [standard, hdr]);
  const request = quickPlayRequest(series, await show(), '01', '1080');
  assert.deepEqual(calls, ['display', 'films/Example HDR', 'films/Example']);
  assert.equal(request.hdr, true);
  assert.equal(request.magnet, hdr.magnet);
  assert.equal(request.quality, '2160');
  assert.deepEqual(request.alternates?.map(source => source.magnet), [standard.magnet]);
  assert.equal(standardRelease(request, '1080')?.magnet, standard.magnet);
});

test('an SDR provider cannot hide a lower-priority HDR source, or vice versa', async () => {
  for (const firstHdr of [true, false]) {
    const { show } = fixture(async id => (id === primary.id) === firstHdr ? [hdr] : [standard],
      ['hdr10'], [primary, spare]);
    const details = await show();
    assert.equal(details.episode['1'].provider, firstHdr ? primary.id : spare.id);
    const episode = quickPlayRequest(series, details, '01', '1080');
    assert.equal(episode.magnet, hdr.magnet);
    assert.equal(standardRelease(episode, '1080')?.magnet, standard.magnet);
  }
});

test('an unseeded HDR, a different year and unsupported formats are skipped even in a broad feed', async () => {
  const results = [
    { ...hdr, seeders: 0 }, release('c', '2160p.DoVi', 55), release('d', '2160p.HLG', 66),
    { ...hdr, title: 'Example.2021.2160p.HDR' }, standard
  ];
  const { show } = fixture(async () => results);
  const request = quickPlayRequest(series, await show(), '01', '1080');
  assert.equal(request.magnet, standard.magnet);
  assert.equal(request.hdr, undefined);
  assert.equal(request.alternates, undefined);
});

test('HDR alternatives never crowd out the preferred standard quality or cause a retry loop', async () => {
  const copies = [...'cdef1'].map(hash => release(hash, '2160p.HDR10', 100));
  const { show } = fixture(async () => [...copies, hdr, standard, release('2', '2160p'), release('3', '720p')]);
  const request = quickPlayRequest(series, await show(), '01', '1080');
  assert.equal(request.alternates?.filter(choice => choice.hdr).length, 3);
  const fallback = standardRelease(request, '1080')!;
  assert.equal(fallback.magnet, standard.magnet);
  assert.equal(fallback.hdr, undefined);
  assert.deepEqual(fallback.alternates.map(source => source.quality), ['720']);
  assert.equal(standardRelease(fallback, '1080'), undefined);
});

test('the same torrent under two labels and different trackers is never its own fallback', async () => {
  const duplicate = { ...release('a', '1080p'), magnet: hdr.magnet + '&tr=other' };
  const { show } = fixture(async () => [hdr, duplicate]);
  const request = quickPlayRequest(series, await show(), '01', '1080');
  assert.equal(standardRelease(request, '1080'), undefined);
});

test('a standard display makes a plain query, and anime keeps its original search and ranking', async () => {
  const disabled = fixture(async () => [hdr, standard], []);
  const request = quickPlayRequest(series, await disabled.show(), '01', '1080');
  assert.equal(request.magnet, standard.magnet);
  assert.deepEqual(disabled.calls, ['display', 'films/Example']);
  const anime = fixture(async () => [hdr, standard], ['hdr10'], [indexProvider, primary]);
  const details = await anime.sources.loadShow('anilist-1234567', 'UTC');
  assert.equal(details.episode['1'].hdr, undefined);
  assert.equal(details.episode['1'].downloads.length, 2);
  await anime.sources.releaseSources('anime')[0].load('Example');
  assert.deepEqual(anime.calls, ['index/Example', 'index/Example']);
});

test('the search page asks only enabled general providers and rechecks before the ordinary query', async () => {
  const enabled = [primary, indexProvider];
  const { calls, sources } = fixture(async () => { enabled.shift(); return [hdr]; }, ['hdr10'], enabled);
  const [source] = sources.releaseSources('general');
  assert.deepEqual(await source.load('Example'), [hdr]);
  assert.deepEqual(calls, ['display', 'films/Example HDR']);
});

test('a provider needed only for a standard backup skips extra HDR queries', async () => {
  const { calls, show } = fixture(async id => id === primary.id ? [hdr] : [standard], ['hdr10'], [primary, spare]);
  const details = await show();
  assert.deepEqual(calls, ['display', 'films/Example HDR', 'films/Example', 'more/Example']);
  assert.equal(details.episode['1'].standard?.[0].magnet, standard.magnet);
});

test('a dead standard copy cannot hide a seeded backup at another provider', async () => {
  const dead = { ...standard, seeders: 0 };
  const available = release('c', '720p', 9);
  const { show } = fixture(async id => id === primary.id ? [hdr, dead] : [available], ['hdr10'], [primary, spare]);
  const request = quickPlayRequest(series, await show(), '01', '1080');
  assert.equal(request.magnet, hdr.magnet);
  assert.equal(standardRelease(request, '1080')?.magnet, available.magnet);
});

test('an outage in the standard query keeps a valid HDR result available for playback', async () => {
  const { show } = fixture(async (_, term) => {
    if (term.endsWith(' HDR')) return [hdr];
    throw new Error('Standard feed unavailable');
  });
  const details = await show();
  const request = quickPlayRequest(series, details, '01', '1080');
  assert.equal(request.magnet, hdr.magnet);
  assert.equal(standardRelease(request, '1080'), undefined);
  assert.deepEqual(details.providerWarnings, ['Standard feed unavailable']);
});

test('a 4K HDR label before the resolution matches without rewriting the actual release name', async () => {
  const tagged = { ...hdr, title: 'Example.HDR10.4K.WEB-DL' };
  const { show } = fixture(async () => [tagged, standard, { ...release('c', '4K'), seeders: 999 }]);
  const episode = quickPlayRequest(series, await show(), '01', '1080');
  assert.equal(episode.releaseTitle, tagged.title);
  assert.equal(episode.hdr, true);
  assert.equal(episode.quality, '2160');
  assert.equal(standardRelease(episode, '1080')?.magnet, standard.magnet);
});

test('a failed alias search for HDR never erases an existing standard result', async () => {
  const named = { ...film, title: { english: 'Example', romaji: 'Example 2020' } };
  const { show } = fixture(async (_, term) => {
    if (term.includes('2020')) throw new Error('Bad alias');
    return [standard];
  }, ['hdr10'], [primary], named);
  const details = await show();
  assert.equal(details.episode['1'].downloads[0].magnet, standard.magnet);
  assert.deepEqual(details.providerWarnings, ['Bad alias']);
});

test('a general archive can identify HDR from a magnet display name without assuming unknown seed counts', () => {
  const preferred = { magnet: hdr.magnet + '&dn=Example%20HDR10', torrent: '', res: '2160' };
  const ordinary = { magnet: standard.magnet, torrent: '', res: '1080' };
  const downloads = [preferred, ordinary];
  const releases = [{ episode: '01', show: 'Example', time: '', release_date: '', downloads }];
  const result = generalArchive(releases, ['hdr10']);
  assert.deepEqual(result.hdr[0].downloads, [preferred]);
  assert.deepEqual(result.standard[0].downloads, [ordinary]);
  assert.deepEqual(generalArchive(releases, []).hdr, []);
});

test('an unseeded HDR hash cannot reappear under a standard title', async () => {
  const search = generalSearch(async term => term.endsWith(' HDR')
    ? [{ ...hdr, seeders: 0 }] : [release('a', '2160p'), standard], ['hdr10'], () => undefined);
  assert.deepEqual(await search.all('Example'), [standard]);
});

test('HLG-only devices request HLG and ignore incompatible HDR10', async () => {
  const hlg = release('c', '2160p.HLG');
  const { calls, show } = fixture(async () => [hdr, hlg, standard], ['hlg']);
  const details = await show();
  assert.deepEqual(calls, ['display', 'films/Example HLG', 'films/Example']);
  assert.equal(details.episode['1'].downloads[0].magnet, hlg.magnet);
});

test('a failed optional HDR query does not block a plain search or suppress its HDR matches', async () => {
  const { show } = fixture(async (_, term) => {
    if (term.endsWith(' HDR')) throw new Error('Filtered query failed');
    return [standard, hdr];
  });
  const result = await show();
  assert.deepEqual(result.providerWarnings, ['Filtered query failed']);
  assert.equal(result.episode['1'].hdr, true);
  assert.equal(result.episode['1'].standard?.[0].magnet, standard.magnet);
});

test('only matching episodes receive an HDR first choice and a backup for their own episode', async () => {
  const season = { ...film, page: page + '-s2', format: 'TV', episodes: 2, title: { english: 'Example Season 2' } };
  const first = { ...hdr, title: 'Example.S02E01.2160p.HDR' };
  const pack = { ...standard, title: 'Example.S02.1080p' };
  const other = { ...release('c', '2160p.HDR'), title: 'Example.S01E02.2160p.HDR' };
  const { show } = fixture(async () => [first, pack, other], ['hdr10'], [primary], season);
  const { episode } = await show();
  assert.equal(episode['1'].hdr, true);
  assert.equal(episode['1'].standard?.[0].magnet, pack.magnet);
  assert.equal(episode['2'].hdr, undefined);
  assert.equal(episode['2'].downloads[0].magnet, pack.magnet);
});

test('watch next can stay in a working standard season pack after falling back from HDR', async () => {
  const season = { ...film, page: page + '-s2', format: 'TV', episodes: 2, title: { english: 'Example Season 2' } };
  const preferred = { ...hdr, title: 'Example.S02.2160p.HDR' };
  const backup = { ...standard, title: 'Example.S02.1080p' };
  const { show } = fixture(async () => [preferred, backup], ['hdr10'], [primary], season);
  const next = (await show()).episode['2'];
  assert.equal(playbackSource(next, next.downloads[0]).magnet, preferred.magnet);
  const continuing = playbackSource(next, next.downloads[0], backup.magnet);
  assert.equal(continuing.magnet, backup.magnet);
  assert.equal(continuing.hdr, undefined);
  assert.equal(continuing.alternates, undefined);
});

test('a full-length query is never extended beyond the provider limit', async () => {
  const calls: string[] = [];
  const search = generalSearch(async term => { calls.push(term); return [hdr]; }, ['hdr10'], reason => { throw reason; });
  const term = 'é'.repeat(80);
  assert.deepEqual(await search.hdr(term), [hdr]);
  assert.deepEqual(await search.standard(term), []);
  assert.deepEqual(calls, [term]);
});
