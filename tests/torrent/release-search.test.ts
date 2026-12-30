import assert from 'node:assert/strict';
import test from 'node:test';
import { findReleaseEpisodes, hasReleaseEpisodes, releaseEpisodes } from '$lib/torrent/release-search';
import { normalizeSearchReleases } from '$lib/torrent/releases/validation';
import type { SearchRelease } from '$lib/torrent/types';

const series = { title: 'Fool Night', aliases: ['Fūru Naito'], episodes: 12, status: 'FINISHED', year: 2026 };

function failOnWarning(reason: unknown): never {
  throw reason;
}

function release(title: string, hash = 'a', seeders = 10): SearchRelease {
  return {
    title, infoHash: hash.repeat(40), magnet: 'magnet:?xt=urn:btih:' + hash.repeat(40), seeders, trusted: false, remake: false,
    publishedAt: 'Thu, 26 Nov 2026 12:00:00 -0000'
  };
}

test('normalizes only unique, bounded releases with valid v1 info hashes and seed counts', () => {
  const valid = release('Fool Night S01 1080p');
  const uppercase = { ...valid, infoHash: 'A'.repeat(40), unknown: 'ignored' };
  const invalid = [
    null, 'invalid', { ...valid, title: '\u0001unsafe' }, { ...valid, infoHash: 'b'.repeat(39) },
    { ...valid, seeders: -1 }, { ...valid, seeders: 2.5 }, { ...valid, trusted: 1 },
    { ...valid, magnet: undefined }, { ...valid, magnet: 'magnet:?xt=urn:btih:' + 'b'.repeat(40) },
    { ...valid, magnet: valid.magnet + '0' }, { ...valid, magnet: valid.magnet + '&tr=' + 'x'.repeat(8192) }
  ];
  assert.deepEqual(normalizeSearchReleases(invalid), []);
  assert.deepEqual(normalizeSearchReleases([uppercase, valid]), [valid]);
  assert.throws(() => normalizeSearchReleases(new Array(201).fill(valid)));
  assert.throws(() => normalizeSearchReleases({}));
});

function seasonPacks() {
  return [
    release('[Group] Fool Night - 01 ~ 12 [1080p NF WEB-DL HEVC EAC3][MultiSub] [BATCH]'),
    release('Fool Night S01 1080p NF WEB-DL (Multi-Subs) (Batch)', 'b', 500),
    release('[Group] Fool Night - 01 ~ 12 [720p][BATCH]', 'c')
  ];
}

test('maps bounded season packs into one episode per number with one torrent per resolution', () => {
  const episodes = releaseEpisodes(series, seasonPacks());
  assert.equal(episodes.length, 12);
  assert.deepEqual(episodes.map((item) => item.episode), Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')));
  assert.equal(episodes[0].release_date, '2026-11-26T12:00:00.000Z');
  for (const episode of episodes) {
    assert.equal(episode.downloads.length, 2);
    assert.ok(episode.downloads.every((item) => item.batch));
    assert.equal(episode.downloads[0].magnet, 'magnet:?xt=urn:btih:' + 'b'.repeat(40));
  }
});

test('unnumbered packs only infer every episode after the season finishes', () => {
  assert.equal(releaseEpisodes(series, [release('[Group] Fool Night S1 (Dual-Audio) 1080p')]).length, 12);
  assert.equal(releaseEpisodes({ ...series, status: 'RELEASING' }, [release('Fool Night S1 720p')]).length, 0);
});

test('matches explicit episode patterns, aliases, films and distinct seasons', () => {
  for (const title of [
    '[Group] Fool Night - 03v2 (1080p) [ABCD].mkv', 'Fool.Night.S01E03.1080p.WEB-DL.mkv',
    'Fūru Naito Episode 3 [720p]', 'Fool Night (2026) - 03 [1920x1080]', 'Fool Night [03] [1080p]',
    '[Group] Fool Night S01 - 03 [1080p]', 'Fool_Night_S01E03_1080p_WEB-DL.mkv',
    'Fool' + ' '.repeat(600) + 'Night - 03 [720p]'
  ]) {
    assert.deepEqual(releaseEpisodes(series, [release(title)]).map((item) => item.episode), ['03'], title);
  }
  assert.equal(releaseEpisodes({ title: 'Example Season 2' }, [release('Example S02E01 [1080p]')])[0].episode, '01');
  assert.equal(releaseEpisodes({ title: 'Example', format: 'MOVIE' }, [release('Example (2025) [BD 1080p]')])[0].episode, '01');
});

test('unrelated shows, other seasons, specials and impossible ranges do not create playable episodes', () => {
  for (const title of [
    'Fool Night Special - 01 [1080p]', 'Fool Night S02E01 [1080p]', 'Fool Night - 13 [1080p]',
    'Fool Night - 02 ~ 01 [1080p]', 'Fool Night - 01', 'Fool Night [1080p]',
    'Fool Night (2019) - 02 [720p]', 'Fool Night S01-S02 (Complete) [1080p]',
    'Fool Night S01 OVA [1080p]', 'Fool Night S01E01-S02E12 (1080p)', 'Fool Night Trailer 01 (720p)'
  ]) assert.equal(hasReleaseEpisodes(series, [release(title)]), false, title);
  assert.equal(hasReleaseEpisodes({ title: 'Example' }, [release('Example - 01-9999 [1080p]')]), false);
});

function rankedReleases() {
  return [
    release('Fool Night - 01-12 [720p]', 'a', 100),
    release('Fool Night - 01 [720p]', 'b', 11),
    { ...release('Fool Night - 01 [720p]', 'c', 5), trusted: true },
    { ...release('Fool Night - 01 [720p]', 'd', 99), trusted: true, remake: true },
    release('Fool Night - 02 [720p]', 'e', 0),
    release('Fool Night - 03 [720p]', '1', 200),
    { ...release('Fool Night - 03 [720p]', '2', 200), trusted: true }
  ];
}

test('orders releases by total seeders regardless of feed order and trust breaks ties', () => {
  const results = rankedReleases();
  const episodes = releaseEpisodes(series, results);
  assert.deepEqual(episodes, releaseEpisodes(series, results.reverse()));
  assert.ok(episodes.find((item) => item.episode === '01')?.downloads[0].magnet.endsWith('a'.repeat(40)));
  assert.ok(episodes.find((item) => item.episode === '03')?.downloads[0].magnet.endsWith('2'.repeat(40)));
  assert.ok(episodes.find((item) => item.episode === '02')?.downloads[0].magnet.endsWith('a'.repeat(40)));
});

const preferred = { ...release('[Erai-raws] Fool Night - 01 ~ 12 [1080p NF WEB-DL HEVC EAC3][MultiSub] [BATCH]'), torrentId: '123' };
const alternate = { ...release('[Group] Fool Night S01 720p (Multi-Subs) (Batch)', 'b'), torrentId: '456' };

async function verifiedEpisodes() {
  const calls: string[] = [];
  const episodes = await findReleaseEpisodes(async () => [preferred, alternate], series, [], failOnWarning,
    async (id, hash) => {
      calls.push(id);
      assert.equal(hash, preferred.infoHash);
      return Array.from({ length: 12 }, (_, i) => i + 1);
    });
  assert.deepEqual(calls, ['123']);
  return episodes;
}

test('Fool Night uses one verified torrent source for the whole season and reuses the requested quality', async () => {
  const episodes = await verifiedEpisodes();
  assert.equal(episodes.length, 12);
  for (const episode of episodes) {
    assert.equal(episode.downloads.length, 2);
    assert.equal(episode.downloads[0].magnet, preferred.magnet);
    assert.equal(episode.downloads[0].batch, true);
    assert.equal(episode.downloads[0].res, '1080');
  }
});

test('invalid torrent identifiers are dropped without changing the native magnet', () => {
  for (const torrentId of [-1, 123, '', 'a'.repeat(65), '0&xs=https://invalid.example/']) {
    const [invalid] = normalizeSearchReleases([{ ...preferred, torrentId }]);
    assert.equal(invalid.torrentId, undefined);
    assert.equal(releaseEpisodes(series, [invalid])[0].downloads[0].magnet, preferred.magnet);
  }
});

test('older packs with missing ranges or catalog counts use only uniquely numbered files', async () => {
  for (const title of [
    '[Group] Night Train [BD 1080p HEVC]', 'Night Train (Complete) [720p]',
    'Night Train S01 1080p', 'Night.Train.S01.COMPLETE.1080p.WEB-DL',
    'Night Train Season 1 [Dual Audio]', 'Night Train [Dual Audio]', 'Night Train - Collection [1080p]'
  ]) {
    const pack = { ...release(title), torrentId: '789' };
    const show = { title: 'Night Train', status: 'FINISHED' };
    assert.equal(hasReleaseEpisodes(show, [pack]), true, title);
    const episodes = await findReleaseEpisodes(async () => [pack], show, [], failOnWarning, async () => [1, 3, 12]);
    assert.deepEqual(episodes.map((item) => item.episode), ['01', '03', '12'], title);
    assert.ok(episodes.every(({ downloads }) => downloads[0].batch), title);
    if (!title.includes('p')) assert.equal(episodes[0].downloads[0].res, '');
  }
});

test('verified pack files override inferred episode ranges and respect the series length', async () => {
  const inferred = { ...release('Fool Night Season 1 [1080p]'), torrentId: '456' };
  const sparse = await findReleaseEpisodes(async () => [inferred], series, [], failOnWarning, async () => [1, 3, 99]);
  assert.deepEqual(sparse.map((item) => item.episode), ['01', '03']);
  const empty = await findReleaseEpisodes(async () => [inferred], series, [], failOnWarning, async () => []);
  assert.deepEqual(empty, []);
});

test('same-season ranges, bounded partial packs and alternative numbering are recognized', async () => {
  for (const title of [
    'Fool Night S01E01-S01E12 1080p', 'Fool Night S01E01-E12 1080p',
    'Fool Night (01-12) [720p]', 'Fool Night Eps 01-12 [720p]',
    'Fool Night 1-12 Complete [1080p]', 'Fool Night Season 1 - 01 ~ 12 [1080p]',
    'Fool Night [01–12] (1080p)'
  ]) {
    const episodes = releaseEpisodes(series, [release(title)]);
    assert.equal(episodes.length, 12, title);
    assert.equal(episodes[0].downloads[0].batch, true);
  }
  const pack = { ...release('Fool Night - 05-10 [1080p]'), torrentId: '44' };
  const rows = await findReleaseEpisodes(async () => [pack], series, [], failOnWarning, async () => [4, 5, 8, 11]);
  assert.deepEqual(rows.map((item) => item.episode), ['05', '08']);
});

test('an unavailable file list preserves explicit ranges and does not invent an unlabelled season', async () => {
  const errors: unknown[] = [];
  const inspect = async () => { throw new Error('No file list'); };
  const pack = { ...release('Fool Night - 01 ~ 12 [720p]'), torrentId: '11' };
  const episodes = await findReleaseEpisodes(async () => [pack], series, [], (err) => errors.push(err), inspect);
  assert.equal(episodes.length, 12);
  assert.equal(errors.length, 1);
  const old = { ...pack, title: 'Fool Night [1080p]' };
  assert.deepEqual(await findReleaseEpisodes(async () => [old], series, [], (err) => errors.push(err), inspect), []);
  assert.equal(errors.length, 2);
});

test('pack probes stay bounded and skip unrelated shows, extra videos and already covered episodes', async () => {
  const titles = ['Fool Night S02 [1080p]', 'Fool Night [1080p].mkv', 'Fool Night Movie (1080p)',
    'Another Show [1080p]', 'Fool Night S01-S02 1080p'];
  const unrelated = titles.map((title) => ({ ...release(title), torrentId: '123' }));
  assert.equal(hasReleaseEpisodes(series, unrelated), false);
  const packs = Array.from({ length: 10 }, (_, i) => ({ ...release('Fool Night [BD 1080p]', i.toString()), torrentId: String(i + 1) }));
  const inspected: string[] = [];
  const episodes = await findReleaseEpisodes(async () => [...unrelated, ...packs], series, [], failOnWarning, async (id) => {
    inspected.push(id);
    return [];
  });
  assert.deepEqual(episodes, []);
  assert.equal(inspected.length, 3);
  assert.equal(inspected.includes('123'), false);
});

test('a full older search checks season labels even if the batch keyword misses', async () => {
  const queries: string[] = [];
  const full = Array.from({ length: 75 }, () => release('Other - 01 (1080p)'));
  const episodes = await findReleaseEpisodes(async (query) => {
    queries.push(query);
    if (query === 'Night Train Season 2') return full;
    if (query === 'Night Train S02') return [release('Night Train S02 (1080p)')];
    return [];
  }, { title: 'Night Train Season 2', episodes: 3, status: 'FINISHED' }, [], failOnWarning);
  assert.deepEqual(queries, ['Night Train Season 2', 'Night Train Season 2 batch', 'Night Train S02']);
  assert.deepEqual(episodes.map((item) => item.episode), ['01', '02', '03']);
});

test('alternate magnets are limited to seeded releases of the same episode and resolution', () => {
  const rows = releaseEpisodes(series, [
    release('Fool Night - 01 ~ 12 [1080p]', 'a', 100),
    release('Fool Night - 02 ~ 04 [1080p]', 'b', 80),
    release('Fool Night - 01 ~ 12 [1080p]', 'c', 0),
    release('Fool Night - 01 ~ 12 [720p]', 'd', 30)
  ]);
  assert.equal(rows[0].downloads[0].alternates, undefined);
  assert.deepEqual(rows[1].downloads[0].alternates, [{
    magnet: 'magnet:?xt=urn:btih:' + 'b'.repeat(40), quality: '1080',
    releaseTitle: 'Fool Night - 02 ~ 04 [1080p]', seeders: 80
  }]);
  assert.equal(rows[4].downloads[0].alternates, undefined);
});

test('a release offers at most three alternate magnets per quality', () => {
  const many = Array.from({ length: 10 }, (_, i) => release('Fool Night S01 1080p', String(i), 50 - i));
  assert.equal(releaseEpisodes(series, many)[0].downloads[0].alternates?.length, 3);
});

test('a bare alias cannot pull a first-season pack into an explicitly numbered sequel', () => {
  const sequel = { title: 'Night Train Season 2', aliases: ['Night Train'], episodes: 12, status: 'FINISHED' };
  const wrongSeason = [release('Night Train S01 (1080p)'), release('Night Train Complete (720p)')];
  assert.equal(hasReleaseEpisodes(sequel, wrongSeason), false);
  assert.equal(releaseEpisodes(sequel, [release('Night Train S02 Complete [1080p]')]).length, 12);
});

test('a newly dropped season with delayed catalog status only exposes confirmed episode files', async () => {
  const airing = { ...series, status: 'RELEASING' };
  const batch = { ...release('Fool Night S01 1080p (Batch)'), torrentId: '7' };
  assert.deepEqual(releaseEpisodes(airing, [batch]), []);
  const available = await findReleaseEpisodes(async () => [batch], airing, [], failOnWarning, async () => [1, 2, 4]);
  assert.deepEqual(available.map((entry) => entry.episode), ['01', '02', '04']);
  assert.equal(hasReleaseEpisodes({ ...series, status: 'NOT_YET_RELEASED' }, [batch]), false);
});
