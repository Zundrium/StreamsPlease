import assert from 'node:assert/strict';
import test from 'node:test';
import { byRating, topRanked } from '../src/lib/catalog/ranking.ts';

function show(id: number, averageScore?: number, popularity?: number) {
  return { anime: { id, averageScore, popularity } };
}

function ids(shows: Array<{ anime: { id: number } }>): number[] {
  return shows.map(({ anime }) => anime.id);
}

test('topRanked orders by score, then popularity, then id', () => {
  const ranked = topRanked([
    show(1, 70, 500),
    show(2, 90, 10),
    show(3, 70, 900),
    show(5, 80, 5),
    show(4, 80, 5)
  ]);
  assert.deepEqual(ids(ranked), [2, 4, 5, 3, 1]);
});

test('byRating keeps unrated shows last without mutating the input', () => {
  const input = [show(1), show(2, 60), show(3, undefined, 50), show(4, 85)];
  assert.deepEqual(ids(byRating(input)), [4, 2, 3, 1]);
  assert.deepEqual(ids(input), [1, 2, 3, 4]);
});

test('topRanked places unscored shows after scored ones by popularity', () => {
  const ranked = topRanked([show(1, undefined, 9_000), show(2, 40, 1), show(3, undefined, 20)]);
  assert.deepEqual(ids(ranked), [2, 1, 3]);
});

test('topRanked drops shows without any signal and respects the limit', () => {
  const input = [show(99), ...Array.from({ length: 12 }, (_, index) => show(index + 1, 50 + index))];
  const ranked = topRanked(input);
  assert.equal(ranked.length, 10);
  assert.equal(ranked[0].anime.id, 12);
  assert.ok(!ids(ranked).includes(99));
  assert.deepEqual(topRanked([show(1), show(2)]), []);
  assert.equal(input[0].anime.id, 99);
});
