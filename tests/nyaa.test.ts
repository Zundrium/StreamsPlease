import assert from 'node:assert/strict';
import test from 'node:test';
import { hasNyaaEpisodes, normalizeNyaaReleases, nyaaEpisodes } from '../src/lib/torrent/nyaa.ts';
import type { NyaaRelease } from '../src/lib/types.ts';

const series = { title: 'Fool Night', aliases: ['Fūru Naito'], episodes: 12, status: 'FINISHED', year: 2026 };

function release(title: string, hash = 'a', seeders = 10): NyaaRelease {
  return {
    title, infoHash: hash.repeat(40), seeders, trusted: false, remake: false,
    publishedAt: 'Thu, 26 Nov 2026 12:00:00 -0000'
  };
}

test('normalizes only unique, bounded Nyaa releases with valid v1 info hashes and seed counts', () => {
  const valid = release('Fool Night S01 1080p');
  const uppercase = { ...valid, infoHash: 'A'.repeat(40), magnet: 'malicious' };
  const invalid = [
    null, 'invalid', { ...valid, title: '\u0001unsafe' }, { ...valid, infoHash: 'b'.repeat(39) },
    { ...valid, seeders: -1 }, { ...valid, seeders: 2.5 }, { ...valid, trusted: 1 }
  ];
  assert.deepEqual(normalizeNyaaReleases(invalid), []);
  assert.deepEqual(normalizeNyaaReleases([uppercase, valid]), [valid]);
  assert.throws(() => normalizeNyaaReleases(new Array(76).fill(valid)));
  assert.throws(() => normalizeNyaaReleases({}));
});

test('maps bounded season packs into one episode per number with one torrent per resolution', () => {
  const episodes = nyaaEpisodes(series, [
    release('[Group] Fool Night - 01 ~ 12 [1080p NF WEB-DL HEVC EAC3][MultiSub] [BATCH]'),
    release('Fool Night S01 1080p NF WEB-DL (Multi-Subs) (Batch)', 'b', 500),
    release('[Group] Fool Night - 01 ~ 12 [720p][BATCH]', 'c')
  ]);
  assert.equal(episodes.length, 12);
  assert.deepEqual(episodes.map((item) => item.episode), Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')));
  assert.equal(episodes[0].release_date, '2026-11-26T12:00:00.000Z');
  for (const episode of episodes) {
    assert.equal(episode.provider, 'nyaa');
    assert.equal(episode.downloads.length, 2);
    assert.ok(episode.downloads.every((item) => item.batch));
    assert.equal(episode.downloads[0].magnet, 'magnet:?xt=urn:btih:' + 'a'.repeat(40));
  }
  assert.equal(nyaaEpisodes(series, [release('[Group] Fool Night S1 (Dual-Audio) 1080p')]).length, 12);
  assert.equal(nyaaEpisodes({ ...series, status: 'RELEASING' }, [release('Fool Night S1 720p')]).length, 0);
});

test('matches explicit episode patterns, aliases, films and distinct seasons', () => {
  for (const title of [
    '[Group] Fool Night - 03v2 (1080p) [ABCD].mkv', 'Fool.Night.S01E03.1080p.WEB-DL.mkv',
    'Fūru Naito Episode 3 [720p]', 'Fool Night (2026) - 03 [1920x1080]', 'Fool Night [03] [1080p]',
    '[Group] Fool Night S01 - 03 [1080p]', 'Fool_Night_S01E03_1080p_WEB-DL.mkv',
    'Fool' + ' '.repeat(600) + 'Night - 03 [720p]'
  ]) {
    assert.deepEqual(nyaaEpisodes(series, [release(title)]).map((item) => item.episode), ['03'], title);
  }
  assert.equal(nyaaEpisodes({ title: 'Example Season 2' }, [release('Example S02E01 [1080p]')])[0].episode, '01');
  assert.equal(nyaaEpisodes({ title: 'Example', format: 'MOVIE' }, [release('Example (2025) [BD 1080p]')])[0].episode, '01');
});

test('unrelated shows, other seasons, specials and impossible ranges do not create playable episodes', () => {
  for (const title of [
    'Fool Night Special - 01 [1080p]', 'Fool Night S02E01 [1080p]', 'Fool Night - 13 [1080p]',
    'Fool Night - 02 ~ 01 [1080p]', 'Fool Night - 01', 'Fool Night [1080p]',
    'Fool Night (2019) - 02 [720p]', 'Fool Night S01-S02 (Complete) [1080p]',
    'Fool Night S01 OVA [1080p]', 'Fool Night S01E01-S02E12 (1080p)', 'Fool Night Trailer 01 (720p)'
  ]) assert.equal(hasNyaaEpisodes(series, [release(title)]), false, title);
  assert.equal(hasNyaaEpisodes({ title: 'Example' }, [release('Example - 01-9999 [1080p]')]), false);
});

test('prefers available individual releases and then trusted, non-remake releases, regardless of feed order', () => {
  const results = [
    release('Fool Night - 01-12 [720p]', 'a', 100),
    release('Fool Night - 01 [720p]', 'b', 11),
    { ...release('Fool Night - 01 [720p]', 'c', 5), trusted: true },
    { ...release('Fool Night - 01 [720p]', 'd', 99), trusted: true, remake: true },
    release('Fool Night - 02 [720p]', 'e', 0)
  ];
  const episodes = nyaaEpisodes(series, results);
  assert.deepEqual(episodes, nyaaEpisodes(series, results.reverse()));
  assert.ok(episodes.find((item) => item.episode === '01')?.downloads[0].magnet.endsWith('c'.repeat(40)));
  assert.ok(episodes.find((item) => item.episode === '02')?.downloads[0].magnet.endsWith('a'.repeat(40)));
});
