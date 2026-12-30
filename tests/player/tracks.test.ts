import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeTracks, selectedTracks, type MpvTrack } from '$lib/player/mpv/tracks';

test('optimistic track changes affect only the chosen kind and leave the observation intact', () => {
  const observed: MpvTrack[] = [
    { type: 'video', id: 1, selected: true },
    { type: 'audio', id: 1, selected: true },
    { type: 'audio', id: 2, selected: false },
    { type: 'sub', id: 2, selected: true }
  ];
  const switched = selectedTracks(observed, 'aid', 2);
  const hidden = selectedTracks(switched, 'sid', 'no');
  assert.deepEqual(observed.map(item => item.selected), [true, true, false, true]);
  assert.deepEqual(switched.map(item => item.selected), [true, false, true, true]);
  assert.deepEqual(hidden.map(item => item.selected), [true, false, true, false]);
});

test('normalizes observed mpv tracks and drops entries without a usable integer id', () => {
  assert.deepEqual(normalizeTracks(null), []);
  assert.deepEqual(
    normalizeTracks([
      { id: 2, type: 'audio', lang: 'jpn', selected: true },
      { id: 'x', type: 'sub' },
      { id: 0, type: 'sub' },
      { id: 3, type: 'chapter' },
      null
    ]),
    [{ id: 2, type: 'audio', lang: 'jpn', title: undefined, codec: undefined, selected: true, external: false }]
  );
});
