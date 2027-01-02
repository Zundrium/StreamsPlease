import assert from 'node:assert/strict';
import test from 'node:test';
import { lowerRelease } from '$lib/player/episodes/playback-request';
import type { EpisodePlaybackRequest } from '$lib/player/types';

const source = (magnet: string, quality: string, seeders: number) => ({ magnet: `magnet:?xt=${magnet}`, quality, seeders });
const request = (quality: string, alternates: EpisodePlaybackRequest['alternates']): EpisodePlaybackRequest => ({
  anilistId: 1, slug: 'show', title: 'Show', imageUrl: '', episode: '1',
  ...source('current', quality, 5), alternates
});
const copies = [source('same', '1080', 9), source('dead', '720', 0), source('small', '480', 3), source('next', '720', 2)];

test('a lower quality copy is the best seeded one below the current quality', () => {
  const lower = lowerRelease(request('1080', copies));
  assert.equal(lower?.magnet, 'magnet:?xt=next');
  assert.equal(lower?.alternates?.length, 3);
});

test('no lower quality copy is offered without one or for an unknown quality', () => {
  assert.equal(lowerRelease(request('480', copies)), undefined);
  assert.equal(lowerRelease(request('', copies)), undefined);
});
