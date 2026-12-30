import assert from 'node:assert/strict';
import test from 'node:test';
import { libraryAiringBadge, librarySection, watchingShows } from '$lib/library/selectors';
import { setEpisodeProgress, setEpisodeWatched } from '$lib/library/watched';
import { syncLibrarySeason } from '$lib/library/metadata';
import { syncLibraryShow, toggleLibraryShow } from '$lib/library/membership';
import { T0, T1, T2, entry, details, scheduleShow, roundTrip } from './fixtures.ts';

function refreshedAiringSeries() {
  const show = details('show-a', 1);
  const schedule = scheduleShow('show-a', 1);
  const next = { episode: 4, airingAt: 1_800_000_000 };
  const seeded = toggleLibraryShow([], {
    ...show, status: 'RELEASING', next_airing_episode: next
  }, schedule, 'Friday', T0);
  const [saved] = roundTrip(seeded);
  return { saved, next, show, schedule, refreshed: syncLibraryShow([saved], show, schedule) };
}

test('reloading and refreshing an airing series retains the countdown', () => {
  const { saved, next, refreshed } = refreshedAiringSeries();
  assert.equal(saved.status, 'RELEASING');
  assert.equal(saved.nextAiringAt, next.airingAt);
  assert.equal(refreshed[0].nextAiringAt, next.airingAt);
  assert.equal(librarySection(refreshed[0]), 'backlog');
  assert.equal(libraryAiringBadge(refreshed[0]), 'Airing');
  assert.equal(librarySection({ ...saved, episodeCount: 3, watchedEpisodes: ['01'] }), 'watching');
});

test('finished titles lose their countdown even when a weekly time survives a provider refresh', () => {
  const { next, show, schedule, refreshed } = refreshedAiringSeries();
  const [finished] = syncLibraryShow(refreshed, { ...show, status: 'FINISHED', next_airing_episode: next }, schedule);
  assert.equal(finished.nextAiringAt, undefined);
  assert.equal(finished.airingTime, '12:00');
  assert.equal(librarySection(finished), 'backlog');
  assert.equal(librarySection({ ...finished, watchedEpisodes: finished.availableEpisodes }), 'completed');
  assert.equal(librarySection({ ...finished, watchedEpisodes: finished.availableEpisodes, episodeCount: 12 }), 'watching');
  assert.equal(librarySection({ ...finished, status: 'CANCELLED' }), 'backlog');
});

test('librarySection keeps series in the backlog until the first episode is watched', () => {
  const watched = ['01', '02', '03'];
  assert.equal(librarySection(entry({ episodeCount: 12 })), 'backlog');
  assert.equal(librarySection(entry({ episodeCount: 12, watchedEpisodes: ['01'] })), 'watching');
  assert.equal(librarySection(entry({ watchedEpisodes: watched })), 'watching');
  assert.equal(librarySection(entry({ episodeCount: 3 })), 'backlog');
  assert.equal(librarySection(entry({ episodeCount: 3, watchedEpisodes: ['01'] })), 'watching');
  assert.equal(librarySection(entry({ episodeCount: 3, watchedEpisodes: watched })), 'completed');
  assert.equal(librarySection(entry({ following: false, discoveryVerdict: 'maybe' })), 'backlog');
  const loved = entry({ following: false, discoveryVerdict: 'love', episodeCount: 3, watchedEpisodes: watched });
  assert.equal(librarySection(loved), 'backlog');
  assert.equal(librarySection(entry({ following: false })), undefined);
});

function finaleCollection() {
  const end = Date.parse(T1) / 1000;
  const old = entry({ status: 'FINISHED', finishedAt: Date.parse(T0) / 1000, watchedEpisodes: ['01'] });
  const airing = entry({ status: 'RELEASING', anilistId: 2, slug: 'ongoing', watchedEpisodes: ['01'] });
  const finale = entry({ status: 'FINISHED', finishedAt: end, anilistId: 3, slug: 'finale',
    episodeCount: 3, watchedEpisodes: ['01', '02'] });
  const upcoming = entry({ status: 'NOT_YET_RELEASED', availableEpisodes: [] });
  const entries = [old, finale, upcoming, airing, entry({ following: false, discoveryVerdict: 'maybe' })];
  return { end, entries, old, airing, finale };
}

test('recent finales keep their position among airing series until watched or seven days pass', () => {
  const { end, entries, old, airing, finale } = finaleCollection();
  assert.deepEqual(watchingShows(entries, end * 1000 + 1), [finale, airing, old]);
  assert.deepEqual(watchingShows(entries, end * 1000 + 604_800_000), [airing, old, finale]);
  const completed = setEpisodeWatched(entries, finale, '03', true, T1);
  assert.deepEqual(watchingShows(completed, end * 1000 + 10), [airing, old]);
  assert.equal(librarySection(completed[1]), 'completed');
  assert.equal(librarySection({ ...finale, availableEpisodes: ['01', '02'] }), 'watching');
  assert.equal(entries[0], old);
});

test('a current weekly schedule identifies older entries without overriding finished or paused shows', () => {
  const now = Date.parse(T1);
  const legacy = entry({ day: 'Friday', airingTime: '15:30', watchedEpisodes: ['01'] });
  const scheduled = new Set([legacy.slug]);
  const old = entry({ slug: 'old', status: 'FINISHED', watchedEpisodes: ['01'] });
  assert.equal(libraryAiringBadge(legacy, now), undefined);
  assert.equal(libraryAiringBadge(legacy, now, scheduled), 'Airing');
  assert.deepEqual(watchingShows([old, legacy], now, scheduled), [legacy, old]);
  assert.equal(libraryAiringBadge({ ...legacy, episodeCount: 3 }, now, scheduled), undefined);
  for (const status of ['FINISHED', 'HIATUS', 'NOT_YET_RELEASED', 'CANCELLED']) {
    assert.equal(libraryAiringBadge({ ...legacy, status }, now, scheduled), undefined);
  }
});

test('a season provider without a next-airing field preserves the known countdown', () => {
  const airing = entry({ status: 'RELEASING', episodeCount: 12, nextAiringAt: 1_800_000_000 });
  const show = { id: 1, season: 'WINTER' as const, seasonYear: 2025, title: { romaji: 'Show A' }, status: 'RELEASING' };
  const [refreshed] = syncLibrarySeason([airing], [show], T1);
  assert.equal(refreshed.nextAiringAt, airing.nextAiringAt);
  const [finished] = syncLibrarySeason([refreshed], [{ ...show, status: 'FINISHED' }], T1);
  assert.equal(finished.nextAiringAt, undefined);
});

test('a provider-only finale refresh starts one grace period and keeps it across reloads and progress changes', () => {
  const initial = entry({ status: 'RELEASING', availableEpisodes: ['01', '02'], episodeCount: 3 });
  const show = details(initial.slug, 1);
  const schedule = scheduleShow(initial.slug);
  const refreshed = syncLibraryShow([initial], show, schedule, undefined, T1);
  const [saved] = roundTrip(refreshed);
  assert.equal(saved.finishedAt, Date.parse(T1) / 1000);
  assert.equal(libraryAiringBadge(saved, Date.parse(T1)), 'Just finished airing');
  const progressed = setEpisodeProgress([saved], saved, 2, T2);
  const [later] = syncLibraryShow(progressed, { ...show, status: 'FINISHED' }, schedule, undefined, T2);
  assert.equal(later.finishedAt, saved.finishedAt);
  assert.equal(libraryAiringBadge(later, Date.parse(T2)), undefined);
  assert.equal(toggleLibraryShow([], { ...show, status: 'FINISHED' }, schedule)[0].finishedAt, undefined);
});

const finishedSeason = {
  id: 1, season: 'WINTER' as const, seasonYear: 2025, title: { romaji: 'Other' },
  status: 'FINISHED', endDate: { year: 2025, month: 1, day: 31 }, episodes: 12
};

test('season metadata fills in the real finale date by AniList ID while preserving episodes and user changes', () => {
  const ongoing = entry({ status: 'RELEASING', episodeCount: 12, watchedEpisodes: ['01'] });
  const other = entry({ anilistId: 2, slug: 'other' });
  const result = syncLibrarySeason([ongoing, other], [finishedSeason], T1);
  assert.equal(result[1], other);
  assert.equal(result[0].status, 'FINISHED');
  assert.equal(result[0].finishedAt, new Date(2025, 0, 31).getTime() / 1000);
  assert.equal(result[0].updatedAt, T0);
  assert.deepEqual(result[0].availableEpisodes, ongoing.availableEpisodes);
  assert.deepEqual(result[0].watchedEpisodes, ['01']);
  assert.equal(syncLibrarySeason(result, [finishedSeason], T2), result);
  assert.equal(syncLibrarySeason(result, [{ ...finishedSeason, status: 'RELEASING' }], T2), result);
  const legacy = entry({ status: 'FINISHED' });
  assert.equal(syncLibrarySeason([legacy], [finishedSeason], T2)[0].finishedAt, result[0].finishedAt);
});
