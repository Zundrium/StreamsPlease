import assert from 'node:assert/strict';
import test from 'node:test';
import { SvelteMap } from 'svelte/reactivity';
import { Held } from '$lib/player/controls/held.svelte';

test('a held value stands still while hidden and is current as soon as it is shown', () => {
  const state = new SvelteMap<string, number>([['hidden', 1], ['time', 5]]);
  const held = new Held(() => state.get('hidden') === 1, () => state.get('time'));
  assert.equal(held.current, 5);
  state.set('time', 9);
  assert.equal(held.current, 5);
  state.set('hidden', 0);
  assert.equal(held.current, 9);
  state.set('time', 10);
  assert.equal(held.current, 10);
});
