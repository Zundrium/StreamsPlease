import assert from 'node:assert/strict';
import test from 'node:test';
import { DetailNavigation, type DetailTarget } from '$lib/catalog/detail-navigation.svelte';
import { ShowDetailsLoader } from '$lib/catalog/show-details.svelte';
import type {
  AniListRelationNode,
  ArchiveIndex,
  ScheduleShow,
  ShowDetails
} from '$lib/catalog/types';
import { catalogPage } from '$lib/torrent/providers';

const original: ScheduleShow = {
  title: 'First', page: 'first', time: '10:00', image_url: '', anilist_id: 1
};
const sequel: AniListRelationNode = {
  id: 2, title: { english: 'Second' }, coverImage: { large: 'https://example.test/second.jpg' }
};
const archive = { shows: [{ page: 'second', title: 'Second', provider: 'archive' }] };
const scheduled: DetailTarget = {
  show: { ...archive.shows[0], image_url: '', time: '15:30', anilist_id: 2 },
  day: 'Friday'
};

test('a saved related show opens immediately and back restores the original schedule day', async () => {
  const navigation = new DetailNavigation({
    saved: (id) => id === sequel.id ? scheduled : undefined,
    index: () => assert.fail('a saved title needs no archive request')
  });
  const { related, back } = navigation;
  navigation.open(original, 'Monday');
  await related(sequel);
  assert.deepEqual(navigation.current, scheduled);
  back();
  assert.deepEqual(navigation.current, { show: original, day: 'Monday' });
  back();
  assert.equal(navigation.current, null);
});

test('confirmed archive matches combine the canonical artwork and scheduled provider identity', async () => {
  const navigation = new DetailNavigation({
    index: async () => archive,
    scheduled: (slug) => slug === 'second' ? scheduled : undefined
  });
  await navigation.related(sequel);
  assert.equal(navigation.current?.day, 'Friday');
  assert.equal(navigation.show?.page, 'second');
  assert.equal(navigation.show?.time, '15:30');
  assert.equal(navigation.show?.anilist_id, 2);
  assert.equal(navigation.show?.provider, 'archive');
  assert.equal(navigation.show?.image_url, 'https://example.test/second.jpg');
});

test('an offline or ambiguous archive falls back to the AniList page without attaching a schedule', async () => {
  const duplicate = { title: 'Second', page: 'another-second', provider: 'archive' };
  const ambiguous = async () => ({ shows: [...archive.shows, duplicate] });
  const offline = async () => { throw new Error('archive unavailable'); };
  for (const index of [ambiguous, offline]) {
    const navigation = new DetailNavigation({ index, scheduled: () => assert.fail('unconfirmed provider') });
    await navigation.related(sequel);
    assert.equal(navigation.show?.page, catalogPage(2));
    assert.equal(navigation.show?.anilist_id, 2);
    assert.equal(navigation.show?.provider, undefined);
    assert.equal(navigation.current?.day, undefined);
  }
});

function pendingNavigation() {
  const index = Promise.withResolvers<ArchiveIndex>();
  const navigation = new DetailNavigation({ index: () => index.promise });
  navigation.open(original);
  const pending = navigation.related(sequel);
  return { navigation, pending, index };
}

test('back and clear invalidate a pending archive lookup before it can open a related show', async () => {
  for (const action of ['back', 'clear'] as const) {
    const { navigation, pending, index } = pendingNavigation();
    navigation[action]();
    index.resolve(archive);
    await pending;
    assert.equal(navigation.current, null);
    assert.equal(navigation.show, undefined);
  }
});

test('a late archive failure cannot replace a new selection or restore discarded history', async () => {
  const { navigation, pending, index } = pendingNavigation();
  navigation.openById(catalogPage(3), 3);
  index.reject(new Error('offline'));
  await pending;
  assert.equal(navigation.show?.anilist_id, 3);
  assert.equal(navigation.show?.page, catalogPage(3));
  navigation.back();
  assert.equal(navigation.current, null);
});

function details(slug: string): ShowDetails {
  return { slug, title: slug, image_url: '', synopsis: '', episode: {}, batch: {} };
}

function pendingDetails(keepPrevious = false) {
  const pending = Promise.withResolvers<ShowDetails>();
  const accepted: string[] = [];
  const loader = new ShowDetailsLoader<string>({
    request: async (slug) => slug === 'pending' ? pending.promise : details(slug),
    accept: (slug, show) => {
      accepted.push(slug);
      return !show.has_series_prequel;
    },
    keepPrevious
  });
  return { loader, pending, accepted };
}

test('late details never trigger acceptance after opening a different show', async () => {
  const { loader, pending, accepted } = pendingDetails();
  const first = loader.load('pending', 'pending');
  assert.equal(loader.loading, true);
  await loader.load('current', 'current');
  pending.resolve(details('pending'));
  await first;
  assert.deepEqual(accepted, ['current']);
  assert.equal(loader.presented?.details.slug, 'current');
  assert.equal(loader.loading, false);
});

test('clearing a pending details request prevents a stale page error', async () => {
  const { loader, pending } = pendingDetails();
  await loader.load('original', 'original');
  const loading = loader.load('pending', 'pending');
  assert.equal(loader.presented, null);
  loader.clear();
  pending.reject(new Error('late'));
  await loading;
  assert.equal(loader.presented, null);
  assert.equal(loader.errorFor('pending'), '');
  assert.equal(loader.loading, false);
});

test('discovery keeps the previous show while a replacement loads and after it fails', async () => {
  const { loader, pending } = pendingDetails(true);
  await loader.load('original', 'original');
  const previous = loader.presented;
  assert.equal(previous?.key, 'original');
  const loading = loader.load('pending', 'pending');
  assert.equal(loader.presented, previous);
  pending.reject(new Error('Provider unavailable'));
  await loading;
  assert.equal(loader.presented, previous);
  assert.equal(loader.errorFor('pending'), 'Provider unavailable');
  assert.equal(loader.errorFor('original'), '');
  assert.equal(loader.loading, false);
});

test('returning to the previous discovery candidate cancels pending work and refreshes the item', async () => {
  const { loader, pending, accepted } = pendingDetails(true);
  await loader.load('original', 'original');
  const loading = loader.load('pending', 'pending');
  await loader.load('original', 'updated');
  pending.resolve(details('pending'));
  await loading;
  assert.equal(loader.presented?.item, 'updated');
  assert.equal(loader.presented?.details.slug, 'original');
  assert.deepEqual(accepted, ['original']);
  assert.equal(loader.loading, false);
});

test('discovery can reject a newly identified sequel without displaying its details', async () => {
  const { loader, pending, accepted } = pendingDetails(true);
  await loader.load('original', 'original');
  const loading = loader.load('pending', 'pending');
  pending.resolve({ ...details('pending'), has_series_prequel: true });
  await loading;
  assert.deepEqual(accepted, ['original', 'pending']);
  assert.equal(loader.presented?.key, 'original');
  assert.equal(loader.loading, false);
});
