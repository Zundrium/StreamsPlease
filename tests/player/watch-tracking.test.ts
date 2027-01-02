import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { lastUnfinishedEntry } from '$lib/library/resume';
import { librarySection, watchingShows } from '$lib/library/selectors';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import { details, entry } from '../library/fixtures.ts';
import { tracking } from './tracking-fixture.svelte.ts';

const page = 'imdb-tt0903747-s2';
const poster = 'https://images.metahub.space/poster/medium/tt0903747/img';
const show = {
  ...details(page, undefined, ['01', '02', '03', '04', '05', '06']),
  status: 'FINISHED', episode_count: 6, image_url: poster
};

function request(episode: string, overrides: Partial<EpisodePlaybackRequest> = {}): EpisodePlaybackRequest {
  return { slug: page, title: 'Example Season 2', imageUrl: '', episode, magnet: '', quality: '1080', ...overrides };
}

test('an unsaved Cinemeta title joins Continue watching with its full details', async t => {
  const fixture = tracking(t);
  fixture.releases.loadShow = async () => show;
  await fixture.play(request('05'));
  fixture.at(9);
  assert.ok(!fixture.library.entries.length);
  fixture.at(20);
  const [saved] = fixture.library.entries;
  assert.equal(saved.anilistId, undefined);
  assert.deepEqual([saved.slug, saved.following, saved.episodeCount, saved.imageUrl], [page, true, 6, poster]);
  assert.deepEqual([saved.availableEpisodes.length, saved.resumePoint?.position], [6, 20]);
  assert.deepEqual(watchingShows([saved]), [saved]);
  assert.equal(lastUnfinishedEntry([saved]), saved);
});

test('anime and backlog titles are followed too, and progress survives missing details', async t => {
  const backlog = entry({ anilistId: 7, slug: 'backlog', following: false, discoveryVerdict: 'maybe' });
  const fixture = tracking(t, [backlog]);
  await fixture.play(request('02', { slug: 'anime', anilistId: 8 }));
  fixture.at(20);
  await fixture.play(request('02', { slug: 'backlog', anilistId: 7 }));
  fixture.at(40);
  const [followed, added] = fixture.library.entries;
  assert.deepEqual([followed.following, followed.resumePoint?.episode], [true, '02']);
  assert.deepEqual([added.anilistId, added.availableEpisodes, added.resumePoint?.position], [8, ['02'], 20]);
});

test('a pasted torrent link never joins the library', async t => {
  const fixture = tracking(t);
  await fixture.play(request('', { slug: `torrent-${'a'.repeat(40)}` }));
  fixture.at(20);
  fixture.at(900);
  assert.ok(!fixture.library.entries.length);
});

test('a series removed during playback stays out until it is played again', async t => {
  const fixture = tracking(t);
  await fixture.play(request('05'));
  fixture.at(20);
  const [saved] = fixture.library.entries;
  fixture.library.toggleShow(details(page), { title: saved.title, page, image_url: '', time: '' });
  await fixture.play(request('05', { magnet: 'other release' }));
  fixture.at(900);
  assert.ok(!fixture.library.entries.length);
  await fixture.episodes.stop();
  fixture.episodes.clear();
  await fixture.play(request('05'));
  fixture.at(60);
  assert.equal(fixture.library.entries.length, 1);
});

test('finishing an episode marks the earlier ones in one save and leaves later ones', async t => {
  const fixture = tracking(t, [entry({ anilistId: undefined, slug: page, availableEpisodes: Object.keys(show.episode).sort() })]);
  fixture.releases.loadShow = async () => show;
  await fixture.play(request('05'));
  fixture.at(5);
  const before = fixture.saves.length;
  fixture.at(900);
  assert.equal(fixture.saves.length, before + 1);
  assert.deepEqual(fixture.library.entries[0].watchedEpisodes, ['01', '02', '03', '04', '05']);
  fixture.progress.setWatched(false);
  assert.deepEqual(fixture.library.entries[0].watchedEpisodes, ['01', '02', '03', '04']);
  fixture.at(950);
  assert.equal(fixture.progress.watched, false);
});

test('details that arrive after the finale complete the series and offer one rating', async t => {
  const fixture = tracking(t);
  const late = Promise.withResolvers<typeof show>();
  fixture.releases.loadShow = () => late.promise;
  await fixture.play(request('06'));
  fixture.at(900);
  assert.deepEqual(fixture.library.entries[0].watchedEpisodes, ['06']);
  late.resolve(show);
  await settle();
  fixture.at(1000);
  const [saved] = fixture.library.entries;
  assert.deepEqual(saved.watchedEpisodes, ['01', '02', '03', '04', '05', '06']);
  assert.equal(librarySection(saved), 'completed');
  assert.deepEqual(fixture.offers.map(({ slug, listStatus }) => [slug, listStatus]), [[page, 'Completed']]);
});

test('a film without reachable details is completed after watching', async t => {
  const fixture = tracking(t);
  fixture.preferences.enabled = [];
  await fixture.play(request('01', { slug: 'imdb-tt0063350', movie: true }));
  fixture.at(900);
  assert.equal(librarySection(fixture.library.entries[0]), 'completed');
});
