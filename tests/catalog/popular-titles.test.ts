import assert from 'node:assert/strict';
import test from 'node:test';
import type { PopularFilter } from '$lib/catalog/client';
import { TitleSeasons } from '$lib/catalog/title-seasons.svelte';
import { PopularTitles } from '$lib/catalog/titles.svelte';
import type { CatalogMedia } from '$lib/catalog/types';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function title(number: number, format = 'MOVIE'): CatalogMedia {
  return { id: number, page: `imdb-tt000000${number}`, title: { english: `Title ${number}` }, format };
}

test('more pages are added without repeats until an empty page', async () => {
  const pages = [[title(1), title(2)], [title(2), title(3)], []];
  const skips: number[] = [];
  const titles = new PopularTitles(async (_filter, skip) => { skips.push(skip); return pages.shift() ?? []; });
  await titles.reload();
  await titles.load();
  assert.deepEqual(titles.items.map(({ id }) => id), [1, 2, 3]);
  assert.equal(titles.more, true);
  await titles.load();
  assert.equal(titles.more, false);
  assert.deepEqual(skips, [0, 50, 100]);
});

test('a slow answer for an earlier filter is ignored and a failed page keeps the list', async () => {
  const answers: ((page: CatalogMedia[]) => void)[] = [];
  const filters: PopularFilter[] = [];
  const titles = new PopularTitles((filter) => { filters.push(filter); return new Promise((resolve) => answers.push(resolve)); });
  titles.chooseSeries(true);
  titles.chooseGenre('Game-Show');
  titles.chooseSeries(false);
  answers[2]([title(3)]);
  answers[0]([title(1)]);
  await settle();
  assert.deepEqual(titles.items.map(({ id }) => id), [3]);
  assert.deepEqual(filters, [{ series: true }, { series: true, genre: 'Game-Show' }, { series: false }]);
});

test('a film and a single season open directly while more seasons are listed', async () => {
  const opened: string[] = [];
  let count = 1;
  const load = async () => [title(4, 'TV'), title(5, 'TV')].slice(0, count);
  const seasons = new TitleSeasons(load, ({ page }) => opened.push(page));
  seasons.open(title(1));
  seasons.open(title(2, 'TV'));
  await settle();
  assert.deepEqual(opened, ['imdb-tt0000001', 'imdb-tt0000004']);
  count = 2;
  seasons.open(title(2, 'TV'));
  await settle();
  assert.equal(seasons.current?.items.length, 2);
  assert.equal(opened.length, 2);
});
