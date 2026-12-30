import assert from 'node:assert/strict';
import test from 'node:test';
import { nearest, nearestAhead, sideGap, type Box } from '$lib/app/remote/geometry';

const box = (left: number, top: number, width: number, height: number): Box =>
  ({ left, top, right: left + width, bottom: top + height });

const poster = box(0, 0, 200, 400);
const playInPoster = box(0, 350, 40, 40);
const nextPoster = box(220, 0, 200, 400);
const posterBelow = box(0, 440, 200, 400);

test('Down enters a control inside a card before the next row and Right skips it', () => {
  const targets = [playInPoster, nextPoster, posterBelow];
  assert.equal(nearestAhead(poster, targets, 'down'), 0);
  assert.equal(nearestAhead(poster, targets, 'right'), 1);
  assert.equal(nearestAhead(playInPoster, [poster, nextPoster, posterBelow], 'down'), 2);
});

test('Up and Left return and an edge has no target', () => {
  assert.equal(nearestAhead(posterBelow, [poster, nextPoster], 'up'), 0);
  assert.equal(nearestAhead(nextPoster, [poster, posterBelow], 'left'), 0);
  assert.equal(nearestAhead(poster, [posterBelow, nextPoster], 'up'), -1);
  assert.equal(nearestAhead(poster, [], 'down'), -1);
});

test('the side gap follows the direction and the nearest box restores lost focus', () => {
  assert.equal(sideGap(poster, nextPoster, 'down'), 20);
  assert.equal(sideGap(poster, nextPoster, 'right'), 0);
  assert.equal(nearest(playInPoster, [nextPoster, posterBelow, box(10, 340, 40, 40)]), 2);
});
