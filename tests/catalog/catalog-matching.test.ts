import assert from 'node:assert/strict';
import test from 'node:test';
import { matchArchiveShow, normalizeCatalogTitle, searchArchive } from '$lib/catalog/matching';
import { shiftSeason } from '$lib/catalog/presentation';

const media = (title: string, synonyms: string[] = []) => ({ id: 1, title: { romaji: title }, synonyms });
const provider = (title: string, page = 'series') => ({ title, page });

test('normalizes entities, spacing and roman season markers consistently without a browser', () => {
  assert.equal(normalizeCatalogTitle('Magic &amp; Knights II'), 'magic knights 2');
  assert.equal(matchArchiveShow(media('Ojou-sama'), [provider('Ojousama')])?.confidence, 1);
  assert.equal(matchArchiveShow(media('Magic Knights 2nd Season'), [provider('Magic Knights S2')])?.confidence, 1);
});

test('does not confuse a base series with a numbered sequel or trust an old saved mismatch', () => {
  assert.equal(matchArchiveShow(media('Magic Knights'), [provider('Magic Knights S2')]), undefined);
  assert.equal(matchArchiveShow(media('Magic Knights S2'), [provider('Magic Knights S3')]), undefined);
  assert.equal(matchArchiveShow(media('Magic Knights'), [provider('Other Show')], { archive: { '1': 'series' } }), undefined);
});

test('uncertain and ambiguous matches never reach confirmed confidence', () => {
  assert.ok((matchArchiveShow(media('Magic Knights'), [provider('Magic Knights Adventure')])?.confidence ?? 1) < 0.95);
  const ambiguous = matchArchiveShow(media('Magic Knights'), [provider('Magic Knights', 'one'), provider('Magic Knights', 'two')]);
  assert.ok(ambiguous && ambiguous.confidence < 0.95);
});

test('archive search and season rollover remain independent of AniList', () => {
  assert.equal(searchArchive('knights magic', [provider('Magic Knights S2')]).length, 1);
  assert.deepEqual(shiftSeason('WINTER', 2026, -1), { season: 'FALL', year: 2025 });
  assert.deepEqual(shiftSeason('FALL', 2026, 1), { season: 'WINTER', year: 2027 });
});

test('the same title in two archives is not ambiguous and follows the archive order', () => {
  const shows = [
    { title: 'Magic Knights', page: 'second--knights', provider: 'second' },
    { title: 'Magic Knights', page: 'knights', provider: 'first' },
    { title: 'Magic Knights', page: 'knights-copy', provider: 'first' }
  ];
  const match = matchArchiveShow(media('Magic Knights'), shows, {});
  assert.equal(match?.provider.page, 'second--knights');
  assert.equal(match?.confidence, 1);
  const saved = matchArchiveShow(media('Magic Knights'), shows.slice(1), { first: { '1': 'knights-copy' }, second: { '1': 'knights' } });
  assert.equal(saved?.provider.page, 'knights-copy');
});
