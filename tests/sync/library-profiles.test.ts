import assert from 'node:assert/strict';
import test from 'node:test';
import { MAIN_PROFILE } from '$lib/library/profile-types';
import type { LibraryStore } from '$lib/library/store.svelte';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profilePreferences, serializeProfile,
  type ProfileData
} from '$lib/sync/profile';
import { details, entry, scheduleShow } from '../library/fixtures.ts';
import { LIBRARY_KEY, ProfileDevice } from '../library/profile-fixture.ts';
import { settle } from '../room/room-fakes.ts';
import { FakeHome } from './profile-fakes.ts';

const id = '1'.repeat(32);
const phoneWriter = '2'.repeat(32);
const desktopWriter = '3'.repeat(32);
const alexId = '4'.repeat(32);
const show = { slug: 'show-a', anilistId: 1 };
const preferences = profilePreferences(DEFAULT_SETTINGS, true);
const watch = (episode: string) => (library: LibraryStore) => void library.setEpisodeWatched(show, episode, true);
const follow = (library: LibraryStore) => library.toggleShow(details('show-a', 1), scheduleShow('show-a', 1));

function linkable(home: FakeHome, name: string, entries = [entry()]) {
  const local = new ProfileDevice();
  local.storage.values.set(LIBRARY_KEY, JSON.stringify(entries));
  local.open();
  const device = home.device(name, { library: [], ratings: [], preferences });
  Object.defineProperty(device.state, 'current', {
    get: () => ({ library: local.use().profiles.main, profiles: local.profiles.shared, ratings: [], preferences }),
    set: (data: ProfileData) => local.use().profiles.applyShared(data.library, data.profiles)
  });
  return { ...device, local };
}

async function linked() {
  const home = new FakeHome();
  const desktop = linkable(home, 'desktop');
  const phone = linkable(home, 'phone');
  const alex = desktop.local.add('Alex');
  desktop.local.edit(alex, follow);
  await Promise.all([desktop.sync.start(), phone.sync.start()]);
  await desktop.sync.pair();
  await phone.sync.join('code');
  await settle(20);
  return { home, desktop, phone, alex };
}

type Linked = Awaited<ReturnType<typeof linked>>;

async function sync(...devices: Linked['desktop'][]) {
  for (const { sync } of devices) {
    await sync.sync();
    await settle(20);
    assert.equal(sync.error, '');
  }
}

function library({ local }: Linked['desktop'], profile: string) {
  const { main, shared } = local.use().profiles;
  return profile === MAIN_PROFILE ? main : shared.list.find((other) => other.id === profile)?.library;
}

const watched = (device: Linked['desktop'], profile: string) => library(device, profile)?.[0].watchedEpisodes;

function dispose({ desktop, phone }: Linked) {
  desktop.sync.dispose();
  phone.sync.dispose();
}

test('linking shares the profiles and their libraries but not which one is active', async () => {
  const devices = await linked();
  const { desktop, phone, alex } = devices;
  assert.equal(phone.local.profiles.enabled, true);
  assert.deepEqual(phone.local.profiles.profiles[1], desktop.local.profiles.profiles[1]);
  phone.local.use().profiles.select(alex);
  await sync(phone, desktop);
  assert.equal(phone.local.profiles.active.id, alex);
  assert.equal(desktop.local.profiles.active.id, MAIN_PROFILE);
  dispose(devices);
});

test('switching the library profile leaves nothing waiting', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const devices = await linked();
  const { desktop, phone, alex } = devices;
  await sync(phone, desktop, phone);
  phone.local.use().profiles.select(alex);
  phone.sync.changed();
  t.mock.timers.tick(500);
  assert.equal(phone.sync.devices.desktop.state, 'current');
  watch('01')(phone.local.library);
  phone.sync.changed();
  t.mock.timers.tick(500);
  assert.equal(phone.sync.devices.desktop.state, 'waiting');
  dispose(devices);
});

async function editBoth({ desktop, phone, alex }: Linked) {
  desktop.local.edit(alex, watch('01'));
  await sync(desktop);
  phone.local.use().profiles.select(alex);
  watch('02')(phone.local.library);
  phone.local.library.setResumePoint(show, '03', 80, 1_400);
  phone.local.profiles.select(MAIN_PROFILE);
  watch('01')(phone.local.library);
}

test('edits to active and inactive profiles sync both ways without mixing', async () => {
  const devices = await linked();
  const { desktop, phone, alex } = devices;
  await editBoth(devices);
  await sync(phone);
  for (const device of [desktop, phone]) {
    assert.deepEqual(watched(device, alex), ['01', '02']);
    assert.deepEqual(watched(device, MAIN_PROFILE), ['01']);
  }
  assert.equal(library(desktop, alex)?.[0].resumePoint?.position, 80);
  dispose(devices);
});

async function removeWhileEditing({ desktop, phone, alex }: Linked) {
  phone.own.online = false;
  desktop.local.use().profiles.remove(alex);
  await sync(desktop);
  phone.local.use().profiles.select(alex);
  watch('03')(phone.local.library);
  phone.own.online = true;
  await sync(phone, desktop);
}

test('a removed profile stays removed after a later offline edit and the device returns to main', async () => {
  const devices = await linked();
  const { desktop, phone } = devices;
  await removeWhileEditing(devices);
  for (const { local } of [desktop, phone]) {
    assert.deepEqual(local.profiles.profiles.map(({ id }) => id), [MAIN_PROFILE]);
    assert.deepEqual(local.library.entries[0].watchedEpisodes, []);
  }
  assert.equal(phone.local.library.profile, MAIN_PROFILE);
  dispose(devices);
});

function withoutProfiles(source: string) {
  const { profiles: _ignored, ...document } = JSON.parse(source);
  return JSON.stringify(document);
}

test('profiles return after an older device drops them and both copies then stay quiet', async () => {
  const devices = await linked();
  const { home, desktop, phone, alex } = devices;
  for (const { own } of [desktop, phone]) {
    own.contents = withoutProfiles(own.contents);
    own.revision++;
  }
  await sync(desktop, phone);
  assert.equal(desktop.own.contents, phone.own.contents);
  assert.equal(library(phone, alex)?.length, 1);
  const writes = home.writes();
  await sync(phone, desktop, phone);
  assert.equal(home.writes(), writes);
  dispose(devices);
});

test('turning profiles off syncs, returns to main and keeps the other libraries', async () => {
  const devices = await linked();
  const { desktop, phone, alex } = devices;
  phone.local.use().profiles.select(alex);
  phone.local.onSwitch = () => watch('02')(phone.local.library);
  desktop.local.use().profiles.setEnabled(false);
  await sync(desktop, phone);
  assert.equal(phone.local.profiles.enabled, false);
  assert.equal(phone.local.profiles.active.id, MAIN_PROFILE);
  await sync(phone);
  assert.deepEqual(watched(desktop, alex), ['02']);
  assert.deepEqual(watched(desktop, MAIN_PROFILE), []);
  dispose(devices);
});

function profileData(name = 'Alex', watchedEpisodes: string[] = []): ProfileData {
  const alex = { id: alexId, name, color: '#15803d', library: [entry({ watchedEpisodes })] };
  return { library: [entry()], ratings: [], preferences, profiles: { enabled: true, list: [alex] } };
}

test('a document without profiles parses and never erases them', () => {
  const older = captureProfile(undefined, { library: [entry()], ratings: [], preferences }, id, phoneWriter, 5);
  assert.equal('profiles' in older, false);
  const known = captureProfile(undefined, profileData(), id, desktopWriter, 1);
  const merged = mergeProfiles(known, parseProfile(serializeProfile(older), id));
  assert.deepEqual(merged, mergeProfiles(older, known));
  const { profiles } = materializeProfile(merged, []);
  assert.equal(profiles?.enabled, true);
  assert.deepEqual(profiles?.list.map(({ id, name, library }) => [id, name, library[0].slug]), [[alexId, 'Alex', 'show-a']]);
  const empty = { ...profileData(), profiles: { enabled: false, list: [] } };
  assert.equal('profiles' in captureProfile(undefined, empty, id, phoneWriter, 5), false);
});

test('renames and episodes merge, and a removal wins over a later rename', () => {
  const initial = captureProfile(undefined, profileData(), id, desktopWriter, 1);
  const renamed = captureProfile(initial, profileData('Alexa', ['01']), id, desktopWriter, 2);
  const seen = captureProfile(initial, profileData('Alex', ['02']), id, phoneWriter, 3);
  const merged = mergeProfiles(renamed, seen);
  assert.deepEqual(merged, mergeProfiles(seen, renamed));
  const [alex] = materializeProfile(merged, []).profiles!.list;
  assert.deepEqual([alex.name, alex.library[0].watchedEpisodes], ['Alexa', ['01', '02']]);
  const removed = captureProfile(initial, { ...profileData(), profiles: { enabled: true, list: [] } }, id, phoneWriter, 2);
  const late = captureProfile(removed, profileData('Back'), id, desktopWriter, 9);
  assert.deepEqual(materializeProfile(mergeProfiles(merged, late), []).profiles?.list, []);
});

test('invalid profiles are rejected', () => {
  const document = captureProfile(undefined, profileData(), id, desktopWriter, 1);
  const { enabled, list: [row] } = document.profiles!;
  const invalid = [
    null, { enabled }, { enabled: [{ ...enabled[0], value: 1 }], list: [] }, { enabled, list: [row, row] },
    { enabled, list: [{ ...row, key: MAIN_PROFILE }] },
    ...[{ name: '' }, { name: 'x'.repeat(41) }, { color: 'red;' }, { library: null }]
      .map((change) => ({ enabled, list: [{ ...row, value: { ...row.value, ...change } }] }))
  ];
  for (const profiles of invalid) {
    assert.throws(() => parseProfile(JSON.stringify({ ...document, profiles }), id), /invalid/);
  }
});
