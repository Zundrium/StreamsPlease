import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryExport, parseLibraryExport } from '$lib/library/backup';
import { libraryEntryMatches, matchLibrarySeries, matchLibraryShow } from '$lib/library/identity';
import { setEpisodeWatched, setEpisodeProgress } from '$lib/library/watched';
import { setResumePoint } from '$lib/library/resume';
import { mergeLibraryEntries } from '$lib/library/merge';
import { entryFromShow } from '$lib/library/metadata';
import { syncLibraryShow, toggleLibraryShow, applyDiscoveryVerdict } from '$lib/library/membership';
import { T0, T1, T2, entry, details, scheduleShow } from './fixtures.ts';

test('export and parse round trip', () => {
  const entries = [entry({ watchedEpisodes: ['02', '01'] }), entry({ anilistId: 2, slug: 'show-b' })];
  const parsed = parseLibraryExport(createLibraryExport(entries));
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0].watchedEpisodes, ['01', '02']);
});

test('mergeLibraryEntries lets the newer side win and unions watched episodes', () => {
  const current = [entry({ following: true, watchedEpisodes: ['01'], updatedAt: T0 })];
  const imported = [entry({ following: false, watchedEpisodes: ['02'], updatedAt: T1 })];
  const [merged] = mergeLibraryEntries(current, imported);
  assert.equal(merged.following, false);
  assert.deepEqual(merged.watchedEpisodes, ['01', '02']);
  const [kept] = mergeLibraryEntries(
    [entry({ following: true, updatedAt: T2 })],
    [entry({ following: false, updatedAt: T1 })]
  );
  assert.equal(kept.following, true);
});

test('an exact AniList ID takes precedence over a provider slug owned by another series', () => {
  const entries = [entry({ anilistId: 1, slug: 'a' }), entry({ anilistId: 2, slug: 'b' })];
  assert.equal(matchLibrarySeries(entries, 2, 'a').index, 1);
  assert.equal(matchLibrarySeries(entries, undefined, 'b').index, 1);
  assert.deepEqual(matchLibrarySeries(entries, 9, 'zzz'), { index: -1, entry: undefined, conflict: false });
  assert.deepEqual(matchLibrarySeries(entries, 9, 'a'), { index: -1, entry: undefined, conflict: true });
  assert.equal(libraryEntryMatches(entries[0], 2, 'a'), false);
  assert.equal(libraryEntryMatches(entries[1], 2, 'a'), true);
});

test('legacy entries and listings without an ID still match by slug', () => {
  const known = entry({ slug: 'original', anilistId: 7 });
  const legacy = entry({ slug: 'legacy', anilistId: undefined });
  const entries = [known, legacy];
  assert.equal(matchLibrarySeries(entries, 7, 'legacy').entry, known);
  assert.equal(matchLibrarySeries(entries, 99, 'legacy').entry, legacy);
  assert.equal(matchLibrarySeries(entries, undefined, 'original').entry, known);
  const updated = syncLibraryShow(entries, details('legacy', 99), scheduleShow('legacy'));
  assert.equal(updated[1].anilistId, 99);
  assert.equal(updated[0], known);
});

test('a different AniList series using the same slug cannot follow, unfollow or overwrite metadata', () => {
  const listed = scheduleShow('shared', 2);
  const next = details('shared', 2);
  for (const following of [false, true]) {
    const entries = [entry({ anilistId: 1, slug: 'shared', following, watchedEpisodes: ['01'] })];
    assert.equal(matchLibraryShow(entries, next, listed).conflict, true);
    assert.equal(toggleLibraryShow(entries, next, listed, undefined, T1), entries);
    assert.equal(syncLibraryShow(entries, next, listed), entries);
    assert.equal(applyDiscoveryVerdict(entries, next, listed, undefined, 'love'), entries);
    assert.equal(applyDiscoveryVerdict(entries, next, listed, undefined), entries);
    assert.doesNotThrow(() => parseLibraryExport(createLibraryExport(entries)));
  }
});

test('a conflicting slug cannot change watched episodes or resume points', () => {
  const entries = [entry({ anilistId: 1, slug: 'shared', watchedEpisodes: ['01'] })];
  const other = { slug: 'shared', anilistId: 2 };
  assert.equal(setEpisodeWatched(entries, other, '02', true), entries);
  assert.equal(setEpisodeProgress(entries, other, 3), entries);
  assert.equal(setResumePoint(entries, other, '02', 70, 120), entries);
});

test('a provider response with the wrong AniList ID cannot change either series', () => {
  const entries = [entry({ anilistId: 1, slug: 'a' }), entry({ anilistId: 2, slug: 'b' })];
  assert.equal(toggleLibraryShow(entries, details('a', 2), scheduleShow('a', 1)), entries);
  assert.equal(syncLibraryShow(entries, details('b', 2), scheduleShow('a', 1)), entries);
});

test('toggling the same series still follows and unfollows without duplication', () => {
  const series = details('shared', 2);
  const show = scheduleShow('shared', 2);
  const created = toggleLibraryShow([], series, show, undefined, T1);
  assert.equal(created.length, 1);
  assert.equal(created[0].following, true);
  assert.equal(created[0].updatedAt, T1);
  const again = toggleLibraryShow(created, series, show, undefined, T2);
  assert.equal(again.length, 0);
});

test('a discovery verdict can refresh a legacy entry and keep its progress', () => {
  const entries = [entry({ anilistId: undefined, slug: 'shared', watchedEpisodes: ['01'] })];
  const next = applyDiscoveryVerdict(entries, details('shared', 2), scheduleShow('shared', 2), undefined, 'love', T1);
  assert.equal(next.length, 1);
  assert.equal(next[0].anilistId, 2);
  assert.equal(next[0].discoveryVerdict, 'love');
  assert.equal(next[0].updatedAt, T1);
  assert.deepEqual(next[0].watchedEpisodes, ['01']);
  assert.equal(applyDiscoveryVerdict(entries, details('other', 5), scheduleShow('other', 5), undefined), entries);
});

test('syncLibraryShow keeps updatedAt and returns the same reference when unchanged', () => {
  const show = details('show-a', 1);
  const schedule = scheduleShow('show-a', 1);
  const seeded = toggleLibraryShow([], show, schedule, undefined, T0);
  const unchanged = syncLibraryShow(seeded, show, schedule, undefined, T2);
  assert.equal(unchanged, seeded);
  assert.equal(syncLibraryShow(seeded, details('nope', 9), scheduleShow('nope', 9)), seeded);

  const changed = syncLibraryShow(seeded, details('show-a', 1, ['01', '02', '03', '04']), schedule, undefined, T2);
  assert.notEqual(changed, seeded);
  assert.equal(changed[0].updatedAt, T0);
  assert.deepEqual(changed[0].availableEpisodes, ['01', '02', '03', '04']);
  assert.equal(seeded[0].availableEpisodes.length, 3);
});

test('syncLibraryShow stores a valid average score and keeps it when details omit it', () => {
  const show = details('show-a', 1);
  const schedule = scheduleShow('show-a', 1);
  const seeded = toggleLibraryShow([], show, schedule, undefined, T0);
  assert.equal(seeded[0].averageScore, undefined);

  const scored = syncLibraryShow(seeded, { ...show, average_score: 84 }, schedule);
  assert.equal(scored[0].averageScore, 84);
  assert.equal(syncLibraryShow(scored, show, schedule), scored);
  assert.equal(syncLibraryShow(scored, { ...show, average_score: 140 }, schedule), scored);
});

test('a refresh replaces an unusable saved image and keeps a usable one', () => {
  const fresh = { ...details('show-a'), image_url: 'https://example.com/new.jpg' };
  const refreshed = (imageUrl: string) => entryFromShow(fresh, scheduleShow('show-a'), undefined, entry({ imageUrl })).imageUrl;
  assert.equal(refreshed('/images/old.jpg'), 'https://example.com/new.jpg');
  assert.equal(refreshed('https://example.com/old.jpg'), 'https://example.com/old.jpg');
});
