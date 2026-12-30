import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import type { BackendCall } from '$lib/backend/command-contract';
import { atPlaybackEnd, completedRatingSeries, playbackRatingSeries } from '$lib/ratings/completion';
import {
  afterSeriesRecommendations, cleanRating, parseRatingsProfile,
  RatingIndex, setRating, validScore
} from '$lib/ratings/model';
import { exportRatings, mergeRatings } from '$lib/ratings/list-transfer';
import { parseRatingFields, readRatingXml, resolveRatingIds } from '$lib/ratings/myanimelist';
import { RatingsStore } from '$lib/ratings/store.svelte';
import type { EpisodePlaybackRequest } from '$lib/player/types';
import type { LibraryEntry } from '$lib/library/types';
import type { MalRating } from '$lib/ratings/types';

const show = { anilistId: 7, slug: 'show', title: 'Show' };
const mapping = { anilistId: 7, malId: 82 };
const imported: MalRating = {
  malId: 82, title: 'Translated show', score: 9, episodes: 3, watched: 3, listStatus: 'Completed'
};
const playback: EpisodePlaybackRequest = { ...show, imageUrl: '', episode: '03', magnet: 'magnet:?example', quality: '720' };
const details = { metadata_id: 7, mal_id: 82, slug: 'show', title: 'Show', status: 'FINISHED', episode_count: 3 };

function entry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    ...show, imageUrl: '', following: true, availableEpisodes: ['01', '02', '03'], watchedEpisodes: ['01', '02'],
    episodeCount: 3, status: 'FINISHED', addedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

test('ratings only accept integers from 1 to 10 and retain no release or room details', () => {
  for (const score of [1, 5, 10]) assert.ok(validScore(score));
  for (const score of [undefined, '1', 0, 3.5, 11, -1, NaN, Infinity]) assert.equal(validScore(score), false);
  assert.throws(() => setRating([], show, 0), /whole number/);
  const rating = cleanRating({ ...playback, score: 10, title: ' A\tshow ', peers: ['guest'] });
  assert.equal(rating?.title, 'A show');
  assert.ok(rating && !('peers' in rating) && !('magnet' in rating) && !('episode' in rating));
  const result = parseRatingsProfile({ prompt: false, ratings: [
    null, { score: 3, title: 'Missing ID' }, { ...show, score: 10, anilistId: 0 },
    { ...show, score: 1, slug: '../show' }, rating, { ...show, score: 3 }
  ] });
  assert.deepEqual(result, { prompt: false, ratings: [rating] });
  assert.deepEqual(parseRatingsProfile(null), { prompt: true, ratings: [] });
});

test('scores follow canonical IDs across slug changes and reject conflicting identities', () => {
  const values = setRating([], { ...show, ...mapping }, 7);
  const index = new RatingIndex(values);
  assert.equal(index.find({ anilistId: 7, slug: 'changed' })?.score, 7);
  assert.equal(index.find({ malId: 82 })?.score, 7);
  assert.equal(index.find({ slug: 'show', anilistId: 8 }), undefined);
  assert.equal(index.find({ anilistId: 7, malId: 30 }), undefined);
  assert.throws(() => setRating(values, { ...show, malId: 30 }, 8), /disagree/);
  const renamed = setRating(values, { ...show, slug: 'renamed' }, 10);
  assert.equal(renamed.length, 1);
  assert.equal(renamed[0].malId, 82);
  assert.deepEqual(setRating(renamed, show, undefined), []);
});

function importWithLocalScore() {
  const original = setRating([], show, 6);
  const rows = [imported, imported, { ...imported, malId: 91, title: 'Show' }];
  const kept = mergeRatings(original, rows, [mapping], false);
  return { original, rows, kept };
}

test('MyAnimeList import prefers local scores and keeps unmapped series', () => {
  const { kept } = importWithLocalScore();
  assert.deepEqual([kept.added, kept.updated, kept.kept, kept.skipped], [1, 0, 1, 1]);
  assert.equal(kept.ratings[0].score, 6);
  assert.equal(kept.ratings[0].malId, 82);
  assert.equal(kept.ratings[1].anilistId, undefined);
  assert.equal(kept.ratings[1].score, 9);
  assert.equal(kept.unlinked, 1);
});

test('explicit import replacement keeps local titles and rejects conflicting IDs', () => {
  const { original, rows, kept } = importWithLocalScore();
  const replaced = mergeRatings(kept.ratings, [imported], [mapping], true);
  assert.equal(replaced.updated, 1);
  assert.equal(replaced.ratings[0].score, 9);
  assert.equal(replaced.ratings[0].title, 'Show');
  assert.equal(original[0].score, 6);
  assert.equal(original[0].malId, undefined);
  assert.equal(mergeRatings(replaced.ratings, [imported], [{ ...mapping, anilistId: 8 }], true).skipped, 1);
  const linked = mergeRatings(replaced.ratings, [rows[2]], [{ malId: 91, anilistId: 99 }], false);
  assert.equal(new RatingIndex(linked.ratings).find({ anilistId: 99 })?.score, 9);
});

test('importing scores preserves local progress and avoids guessing between conflicting mappings', () => {
  const existing = [{ ...show, ...mapping, watched: 2, episodes: 3, listStatus: 'Watching' as const, score: 6 }];
  const result = mergeRatings(existing, [imported], [mapping], true);
  assert.deepEqual(result.ratings, [{ ...existing[0], score: 9 }]);
  assert.equal(mergeRatings(result.ratings, [imported], [mapping], true).kept, 1);
  const conflicting = mergeRatings([], [imported], [mapping, { anilistId: 8, malId: 82 }], true);
  assert.equal(conflicting.unlinked, 1);
  assert.equal(conflicting.ratings[0].malId, 82);
  assert.equal(conflicting.ratings[0].anilistId, undefined);
});

test('export uses the latest tracked progress, preserves imported-only entries and skips missing IDs', () => {
  const library = [entry()];
  const rows = exportRatings([{ ...show, score: 5 }, { ...imported, malId: 99 },
    { title: 'Unknown', slug: 'no-id', score: 6 }], library, [mapping]);
  assert.deepEqual(rows[0], { ...imported, title: 'Show', score: 5, watched: 2, listStatus: 'Watching' });
  assert.deepEqual(rows[1], { ...imported, malId: 99 });
  assert.equal(rows.length, 2);
  assert.deepEqual(library, [entry()]);
});

test('MyAnimeList XML fields reject unrated scores, non-numeric IDs and out-of-range values', () => {
  const fields = new Map([
    ['series_animedb_id', '82'], ['series_title', 'Translated show'], ['series_episodes', '3'],
    ['my_watched_episodes', '3'], ['my_status', '2'], ['my_score', '9']
  ]);
  assert.deepEqual(parseRatingFields(fields), imported);
  for (const score of ['0', '11', '2.5', '+1', '1e1', '']) {
    assert.equal(parseRatingFields(new Map(fields).set('my_score', score)), undefined);
  }
  for (const id of ['-2', '0', '2147483648', '1 a']) {
    assert.equal(parseRatingFields(new Map(fields).set('series_animedb_id', id)), undefined);
  }
});

test('plain and compressed XML are decoded locally and unsafe or oversized inputs fail', async () => {
  const xml = '<myanimelist>日本語</myanimelist>';
  const gzip = (data: string | Buffer) => new Blob([new Uint8Array(gzipSync(data))]);
  assert.equal(await readRatingXml(new Blob([xml])), xml);
  assert.equal(await readRatingXml(gzip(xml)), xml);
  await assert.rejects(readRatingXml(gzip('<!DOCTYPE myanimelist>' + xml)), /declarations/);
  await assert.rejects(readRatingXml(new Blob(['<!ENTITY foo "x">'])), /declarations/);
  await assert.rejects(readRatingXml(new Blob([new Uint8Array([31, 139, 14])])), /could not be read/);
  await assert.rejects(readRatingXml(new Blob([])), /non-empty/);
  await assert.rejects(readRatingXml(gzip(Buffer.alloc(32 * 1024 * 1024 + 1))), /uncompressed/);
});

test('ID lookups are bounded, deduplicated and retain verified mappings if a later batch fails', async () => {
  const batches: number[][] = [];
  const call = (async (_name: string, args: { ids: number[] }) => {
    batches.push(args.ids);
    if (batches.length === 2) throw new Error('offline');
    return [mapping, { anilistId: 1, malId: 0 }, { anilistId: 1, malId: 300 }, undefined];
  }) as BackendCall;
  const ids = Array.from({ length: 205 }, (_, i) => i + 1);
  assert.deepEqual(await resolveRatingIds(call, 'myanimelist', [...ids, 82, -4, 0]), [mapping]);
  assert.deepEqual(batches.map((batch) => batch.length), [200, 5]);
});

test('a stalled catalog lookup does not hold up local MyAnimeList import', async () => {
  let release: (rows: typeof mapping[]) => void;
  const delayed = new Promise<typeof mapping[]>((resolve) => { release = resolve; });
  const call = (() => delayed) as BackendCall;
  const resolved = await resolveRatingIds(call, 'myanimelist', [imported.malId], () => true, 10);
  release!([mapping]);
  const { ratings, unlinked } = mergeRatings([], [imported], resolved, false);
  assert.equal(unlinked, 1);
  assert.equal(ratings[0].score, imported.score);
  assert.equal(ratings[0].malId, imported.malId);
  const retry = mergeRatings(ratings, [imported], [mapping], false);
  assert.equal(retry.ratings.length, 1);
  assert.equal(retry.ratings[0].anilistId, mapping.anilistId);
});

test('a completion during startup waits for saved preferences and skips previously rated series', () => {
  for (const [profile, expected] of [
    [{ prompt: true, ratings: [] }, true],
    [{ prompt: false, ratings: [] }, false],
    [{ prompt: true, ratings: [{ ...show, score: 9 }] }, false]
  ] as const) {
    const store = new RatingsStore({ getItem: () => JSON.stringify(profile), setItem() {} });
    store.offer(show);
    assert.equal(store.dialog, null);
    store.connect('b'.repeat(52));
    assert.equal(Boolean(store.dialog), expected);
    store.connect('y'.repeat(52));
    assert.equal(store.dialog, null);
  }
});

function manualCompletion() {
  const store = new RatingsStore({ getItem: () => null, setItem() {} });
  const offer = () => store.offer({ ...show, ...mapping }, { recommendations: false });
  offer();
  store.connect('b'.repeat(52));
  return { store, offer };
}

test('manual completion offers an unrated title without suggestions and respects preferences and existing scores', () => {
  const { store, offer } = manualCompletion();
  assert.equal(store.dialog?.recommendations, false);
  assert.equal(store.dialog?.completed, true);
  store.dialog = null;
  store.setPrompt(false);
  offer();
  assert.equal(store.dialog, null);
  store.applyProfile({ prompt: true, ratings: [imported] });
  offer();
  assert.equal(store.dialog, null);
  store.applyProfile({ prompt: true, ratings: [] });
  store.offer(show);
  assert.deepEqual(store.dialog, { series: show, completed: true, recommendations: true });
});

function connectedStore() {
  const store = new RatingsStore({ getItem: () => null, setItem() {} });
  store.connect('b'.repeat(52));
  return store;
}

test('remote scores and opt-outs dismiss unanswered prompts', () => {
  const store = connectedStore();
  store.offer(show);
  store.applyProfile({ prompt: false, ratings: [] });
  assert.equal(store.dialog, null);
  store.setPrompt(true);
  store.offer(show);
  store.applyProfile({ prompt: true, ratings: [{ ...show, score: 9 }] });
  assert.equal(store.dialog, null);
  store.rate(show, undefined);
  assert.equal(store.index.find(show), undefined);
});

test('remote scores leave recommendations open until the score disappears', () => {
  const store = connectedStore();
  store.offer(show);
  store.rate(show, 7);
  const recommendations = store.dialog;
  assert.ok(recommendations);
  store.applyProfile({ prompt: true, ratings: [{ ...show, score: 7 }] });
  assert.equal(store.dialog, recommendations);
  store.applyProfile({ prompt: true, ratings: [] });
  assert.equal(store.dialog, null);
});

test('a remote prompt opt-out leaves manual edits open', () => {
  const store = connectedStore();
  store.open(show);
  const edit = store.dialog;
  store.applyProfile({ prompt: false, ratings: [] });
  assert.equal(store.dialog, edit);
});

function quotaLimitedStore(storage: Map<string, string>) {
  return new RatingsStore({
    getItem: (key) => storage.get(key) ?? null,
    setItem(key, value) {
      if (storage.has('streamsplease.catalog-results.v1:extra')) {
        throw Object.assign(new Error('Full'), { name: 'QuotaExceededError' });
      }
      storage.set(key, value);
    },
    get length() { return storage.size; },
    key: (index) => Array.from(storage.keys())[index] ?? null,
    removeItem: (key) => storage.delete(key)
  });
}

test('a large rating import can make room by discarding only regenerable catalog caches', () => {
  const storage = new Map([
    ['streamsplease.catalog-results.v1:extra', 'cached'],
    ['streamsplease.library.v2', 'library'],
    ['streamsplease.ratings.v1.' + 'b'.repeat(52), 'other profile']
  ]);
  const store = quotaLimitedStore(storage);
  store.connect('y'.repeat(52));
  store.importScores([imported], [mapping], false);
  assert.equal(store.ratings.length, 1);
  assert.equal(storage.has('streamsplease.catalog-results.v1:extra'), false);
  assert.equal(storage.get('streamsplease.library.v2'), 'library');
  assert.equal(storage.get('streamsplease.ratings.v1.' + 'b'.repeat(52)), 'other profile');
});

function storedRatings() {
  const saved = new Map<string, string>();
  let failed = false;
  const store = new RatingsStore({
    getItem: (key) => saved.get(key) ?? null,
    setItem(key, value) {
      if (failed) throw new Error('Storage full');
      saved.set(key, value);
    }
  });
  return { store, saved, failWrites: () => { failed = true; } };
}

const firstViewer = 'y'.repeat(52);
const secondViewer = 'b'.repeat(52);

test('a valid profile is needed to rate and previously rated titles are not offered again', () => {
  const { store } = storedRatings();
  store.connect('not-an-id');
  assert.equal(store.ready, false);
  store.connect(firstViewer);
  store.offer(show);
  assert.equal(store.dialog?.completed, true);
  store.dialog = null;
  store.rate(show, 7);
  store.offer(show);
  assert.equal(store.dialog, null);
  store.setPrompt(false);
  assert.equal(store.prompt, false);
});

function twoViewers() {
  const fixture = storedRatings();
  const { store } = fixture;
  store.connect(firstViewer);
  store.rate(show, 7);
  store.setPrompt(false);
  store.connect(secondViewer);
  return fixture;
}

test('profile scores and prompt preference stay local and separate for each viewer', () => {
  const { store, saved } = twoViewers();
  assert.equal(store.prompt, true);
  assert.equal(store.ratings.length, 0);
  store.importScores([imported], [mapping], false);
  assert.equal(store.index.find(show)?.score, 9);
  store.connect(firstViewer);
  assert.equal(store.index.find(show)?.score, 7);
  assert.equal(store.prompt, false);
  assert.equal(saved.size, 2);
});

test('removing a score still allows manual editing and storage failure keeps the last saved ratings', () => {
  const { store, saved, failWrites } = twoViewers();
  store.importScores([imported], [mapping], false);
  store.connect(firstViewer);
  store.rate(show, undefined);
  store.offer(show);
  assert.equal(store.dialog, null);
  store.open(show);
  assert.ok(store.dialog);
  failWrites();
  assert.throws(() => store.rate(show, 9), /could not be saved/);
  assert.equal(store.ratings.length, 0);
  assert.equal(saved.size, 2);
});

test('unreadable saved ratings are left in place until the profile can be recovered', () => {
  const { store, saved } = storedRatings();
  const key = 'streamsplease.ratings.v1.' + firstViewer;
  saved.set(key, '<broken>');
  store.connect(firstViewer);
  assert.ok(store.loadError);
  assert.throws(() => store.setPrompt(true), /unavailable/);
  assert.equal(saved.get(key), '<broken>');
});

test('a completed library series can be rated after watching episodes in any order', () => {
  const completed = entry({ watchedEpisodes: ['01', '02', '03'] });
  assert.equal(completedRatingSeries(completed)?.listStatus, 'Completed');
  assert.equal(completedRatingSeries(entry()), undefined);
  assert.equal(completedRatingSeries({ ...completed, status: 'CANCELLED' }), undefined);
  assert.equal(completedRatingSeries({ ...completed, episodeCount: 4 }), undefined);
  assert.equal(playbackRatingSeries({ ...playback, episode: '01' }, { completed, shared: false }, completed, details)?.malId, 82);
  assert.equal(playbackRatingSeries(playback, { shared: false }, entry(), details), undefined);
  assert.equal(atPlaybackEnd(810, 1000), false);
  assert.equal(atPlaybackEnd(999.5, 1000), true);
  assert.equal(atPlaybackEnd(0, 0), false);
});

test('each room viewer can rate a verified finale without earlier local history or a library entry', () => {
  const shared = { shared: true };
  for (const local of [undefined, entry({ watchedEpisodes: ['03'] })]) {
    const series = playbackRatingSeries(playback, shared, local, details);
    assert.equal(series?.anilistId, 7);
    assert.equal(series?.malId, 82);
    assert.equal(series?.watched, 1);
    assert.equal(series?.listStatus, 'Watching');
  }
  assert.equal(playbackRatingSeries(playback, { shared: false }, undefined, details)?.anilistId, 7);
});

test('a rating prompt requires a confirmed finale and matching metadata', () => {
  const shared = { shared: true };
  assert.equal(playbackRatingSeries(playback, shared, undefined, undefined), undefined);
  for (const episode of ['01', '03.5', '03-special', '04']) {
    assert.equal(playbackRatingSeries({ ...playback, episode }, shared, undefined, details), undefined);
  }
  for (const patch of [{ metadata_id: 8 }, { status: 'NOT_YET_RELEASED' }, { episode_count: 12 }]) {
    assert.equal(playbackRatingSeries(playback, shared, undefined, { ...details, ...patch }), undefined);
  }
});

test('post-rating suggestions skip the seed, duplicates, ratings, followed, watched and passed titles', () => {
  const media = [7, 1, 2, 3, 4, 5, 5, 6, 8, 9, 10].map((id) => ({ id, title: { romaji: String(id) } }));
  const library = [
    entry({ anilistId: 1 }),
    entry({ anilistId: 2, following: false, watchedEpisodes: [], discoveryVerdict: 'pass' }),
    entry({ anilistId: 3, following: false })
  ];
  const index = new RatingIndex([{ anilistId: 4, title: '4', score: 3 }]);
  assert.deepEqual(afterSeriesRecommendations(7, media, library, index).map(({ id }) => id), [5, 6, 8, 9]);
});

test('playback waits for the ending to finish even when a post-credits scene follows', () => {
  const ending = { kind: 'ending', start: 1300, end: 1390 } as const;
  assert.equal(atPlaybackEnd(1300, 1440, ending), false);
  assert.equal(atPlaybackEnd(1389.99, 1440, ending, true), false);
  assert.equal(atPlaybackEnd(1390, 1440, ending), true);
  assert.equal(atPlaybackEnd(1395, 1440, ending), true);
  assert.equal(atPlaybackEnd(1389.5, 1390, ending, true), false);
  assert.equal(atPlaybackEnd(1389.97, 1390, ending), false);
  assert.equal(atPlaybackEnd(1389.97, 1390, ending, true), true);
  assert.equal(atPlaybackEnd(1390, 1390, ending), true);
  assert.equal(atPlaybackEnd(1390, 0, ending), false);
});
