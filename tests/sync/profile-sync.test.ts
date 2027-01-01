import assert from 'node:assert/strict';
import test from 'node:test';

import { PREVIEW_PEOPLE } from '$lib/backend/preview/social';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import type { LibraryEntry } from '$lib/library/types';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profilePreferences, serializeProfile,
  type ProfileData
} from '$lib/sync/profile';
import { ProfileSync } from '$lib/sync/session.svelte';
import { settle as flush } from '../room/room-fakes.ts';
import { createDrive, FakeHome } from './profile-fakes.ts';

const id = '1'.repeat(32);
const phone = '2'.repeat(32);
const desktop = '3'.repeat(32);
const start = Date.UTC(2026, 8, 24);

function show(index: number, watchedEpisodes: string[] = [], time = start): LibraryEntry {
  return {
    anilistId: index, title: 'Show ' + index, slug: 'show-' + index,
    imageUrl: 'https://s4.anilist.co/file/cover.jpg',
    availableEpisodes: ['01', '02', '03'], episodeCount: 3, following: true, watchedEpisodes,
    addedAt: new Date(start).toISOString(), updatedAt: new Date(time).toISOString()
  };
}

function data(): ProfileData {
  return {
    library: [show(1, ['01'])],
    ratings: [{ anilistId: 7, malId: 38, title: 'Rated', score: 9 }],
    preferences: profilePreferences({ ...DEFAULT_SETTINGS, roomDisplayName: 'Viewer' }, true)
  };
}

function localProfileWithPrivateFields() {
  const local = data();
  local.preferences = profilePreferences({
    ...DEFAULT_SETTINGS, roomDisplayName: 'Viewer', shareActivity: true, startOnline: false,
    myAnimeListClientId: 'private-key', useAniSkip: true
  }, false);
  Object.assign(local.library[0], {
    magnet: 'magnet:?xt=private', path: 'file:///local', imageUrl: 'https://evil:secret@example.com/x',
    bannerImageUrl: 'file:///unsafe', trailer: { site: 'youtube', id: 'a', thumbnail: 'http://localhost/private' }
  });
  return local;
}

test('provider choices with any valid ID and https art survive a profile round trip', () => {
  const local = data();
  const torrentProviders = [{ id: 'old-source', enabled: false }, { id: 'index', enabled: true }];
  local.preferences = profilePreferences({ ...DEFAULT_SETTINGS, torrentProviders }, false);
  local.library[0].imageUrl = 'https://covers.example.com/a.jpg';
  const doc = captureProfile(undefined, local, id, phone, start);
  const restored = materializeProfile(parseProfile(serializeProfile(doc), id), []);
  assert.deepEqual(restored.preferences.torrentProviders, torrentProviders);
  assert.equal(restored.library[0].imageUrl, 'https://covers.example.com/a.jpg');
});

test('the portable profile omits credentials, local state, untrusted art and unknown fields', () => {
  const local = localProfileWithPrivateFields();
  const doc = captureProfile(undefined, local, id, phone, start);
  const source = serializeProfile(doc);
  assert.doesNotMatch(source, /private|magnet|evil|file:|shareActivity|startOnline|useAniSkip|preferHdr|localhost/);
  const restored = materializeProfile(parseProfile(source, id), []);
  assert.equal(restored.library[0].imageUrl, '');
  assert.equal(restored.preferences.roomDisplayName, 'Viewer');
  assert.equal(restored.preferences.prompt, false);
  assert.equal(restored.ratings[0].score, 9);
});

function offlineEdits() {
  const initial = captureProfile(undefined, data(), id, desktop, start);
  const a = data();
  a.library = [show(1, ['01', '02'], start + 10), show(2)];
  const b = data();
  b.library = [show(1, ['03'], start + 20)];
  b.preferences.preferredQuality = '480';
  const one = captureProfile(initial, a, id, desktop, start + 10);
  const two = captureProfile(initial, b, id, phone, start + 20);
  return { one, two };
}

test('two devices can finish different episodes offline and undo a previously watched episode', () => {
  const { one, two } = offlineEdits();
  const combined = mergeProfiles(one, two);
  assert.deepEqual(combined, mergeProfiles(two, one));
  assert.deepEqual(mergeProfiles(combined, one), combined);
  const result = materializeProfile(combined, []);
  assert.equal(result.library.length, 2);
  assert.deepEqual(result.library[0].watchedEpisodes, ['02', '03']);
  assert.equal(result.preferences.preferredQuality, '480');
});

test('removing a series and clearing a rating survive merging an older file', () => {
  const original = captureProfile(undefined, data(), id, phone, start);
  const clear = captureProfile(original, { ...data(), library: [], ratings: [] }, id, desktop, start + 1);
  const current = materializeProfile(mergeProfiles(clear, original), []);
  assert.deepEqual(current.library, []);
  assert.deepEqual(current.ratings, []);
  const restored = captureProfile(clear, data(), id, desktop, start + 2);
  assert.equal(materializeProfile(mergeProfiles(restored, clear), []).ratings.length, 1);
});

test('sync does not upload a metadata refresh', () => {
  const local = data();
  const original = captureProfile(undefined, local, id, phone, start);
  local.library[0].title = 'Refreshed title';
  assert.deepEqual(captureProfile(original, local, id, phone, start + 1), original);
});

test('sync does not restore a resume point on a finished episode', () => {
  const original = captureProfile(undefined, data(), id, phone, start);
  const resumed = data();
  resumed.library[0] = {
    ...show(1, ['01'], start + 100),
    resumePoint: { episode: '02', position: 100, duration: 720, updatedAt: new Date(start + 100).toISOString() }
  };
  const viewed = data();
  viewed.library[0] = show(1, ['01', '02'], start + 50);
  const merged = mergeProfiles(
    captureProfile(original, resumed, id, desktop, start + 100),
    captureProfile(original, viewed, id, phone, start + 50)
  );
  assert.equal(materializeProfile(merged, []).library[0].resumePoint, undefined);
});

function upgradedProfile() {
  const known = captureProfile(undefined, data(), id, desktop, start);
  const legacy = data();
  legacy.library[0] = { ...show(1, ['02'], start + 1), anilistId: undefined };
  legacy.ratings[0] = { title: 'Rated', score: 7, malId: 38 };
  const imported = captureProfile(undefined, legacy, id, phone, start + 1);
  const merged = mergeProfiles(known, imported);
  assert.deepEqual(merged, mergeProfiles(imported, known));
  const next = materializeProfile(parseProfile(serializeProfile(merged), id), []);
  return { merged, imported, next };
}

test('a provider-only series and a MAL rating acquire canonical IDs without losing newer edits', () => {
  const { merged, imported, next } = upgradedProfile();
  assert.equal(next.library.length, 1);
  assert.equal(next.library[0].anilistId, 1);
  assert.deepEqual(next.library[0].watchedEpisodes, ['01', '02']);
  assert.equal(next.ratings.length, 1);
  assert.equal(next.ratings[0].anilistId, 7);
  assert.equal(next.ratings[0].score, 7);
  const removed = captureProfile(merged, { ...next, library: [], ratings: [] }, id, desktop, start + 3);
  const after = materializeProfile(mergeProfiles(removed, imported), []);
  assert.deepEqual(after.library, []);
  assert.deepEqual(after.ratings, []);
});

test('equal timestamps still preserve changes to follow state and playback position', () => {
  const local = data();
  const original = captureProfile(undefined, local, id, desktop, start);
  local.library[0].following = false;
  local.library[0].resumePoint = { episode: '02', position: 99, updatedAt: new Date(start).toISOString() };
  const next = captureProfile(original, local, id, phone, start);
  const existing = data().library;
  existing[0].title = 'Current catalog title';
  const merged = materializeProfile(mergeProfiles(next, original), existing);
  assert.equal(merged.library[0].title, 'Current catalog title');
  assert.equal(merged.library[0].following, false);
  assert.equal(merged.library[0].resumePoint?.position, 99);
});

test('unrelated canonical IDs sharing a provider slug are never combined', () => {
  const remote = data();
  remote.library[0].anilistId = 2;
  assert.throws(() => mergeProfiles(
    captureProfile(undefined, data(), id, phone, start),
    captureProfile(undefined, remote, id, desktop, start)
  ), /invalid/);
});

test('an unrelated, malformed, oversized or ambiguous profile cannot replace local data', () => {
  const doc = captureProfile(undefined, data(), id, desktop, start);
  assert.throws(() => parseProfile(serializeProfile(doc), phone));
  assert.throws(() => parseProfile('{', id));
  assert.throws(() => parseProfile(' '.repeat(8_000_001), id), /8 MB/);
  for (const edit of [
    { version: 5 }, { library: [{ ...doc.library[0], key: 'a2' }] },
    { library: [...doc.library, ...doc.library] }, { ratings: [{ ...doc.ratings[0], value: { score: 0 } }] },
    { preferences: [{ key: '__proto__', value: true }] }, { ratings: [{ ...doc.ratings[0], by: 'x' }] }
  ]) {
    assert.throws(() => parseProfile(JSON.stringify({ ...doc, ...edit }), id));
  }
});

test('creating a profile and checking for changes do not rewrite the new file', async () => {
  const drive = createDrive();
  const local = data();
  local.library.push(show(8, ['03', '01']), show(3));
  local.ratings.push({ anilistId: 1, title: 'Show 1', score: 7 });
  const sync = drive.device(local).session();
  await sync.start();
  await sync.connect(true);
  assert.equal(sync.error, '');
  await sync.sync();
  assert.equal(drive.writes(), 0);
  sync.dispose();
});

async function damagedJournal() {
  const drive = createDrive();
  const device = drive.device(data());
  const initial = device.session();
  await initial.start();
  await initial.connect(true);
  const linkedId = initial.link!.id;
  const reads = drive.reads();
  const writes = drive.writes();
  const before = device.state.current;
  initial.dispose();
  device.saved.set(linkedId, '{');
  return { drive, device, initial, reads, writes, before };
}

async function reopenDamagedJournal(fixture: Awaited<ReturnType<typeof damagedJournal>>) {
  const { drive, device, reads, writes, before } = fixture;
  const reopened = device.session();
  await reopened.start();
  assert.equal(reopened.ready, true);
  assert.match(reopened.error, /invalid/);
  await reopened.sync();
  assert.match(reopened.error, /invalid/);
  assert.equal(drive.reads(), reads);
  assert.equal(drive.writes(), writes);
  assert.equal(device.state.current, before);
  return reopened;
}

test('a damaged journal prevents changes to either profile and can be removed by unlinking', async () => {
  const fixture = await damagedJournal();
  const { initial, device } = fixture;
  const reopened = await reopenDamagedJournal(fixture);
  await reopened.disconnect();
  assert.equal(reopened.error, '');
  assert.equal(reopened.link, null);
  assert.equal(device.saved.size, 0);
  await reopened.connect(false);
  assert.deepEqual(reopened.link, initial.link);
  assert.equal(reopened.error, '');
  reopened.dispose();
});

async function twoSessions() {
  const drive = createDrive();
  const first = drive.device(data());
  const second = drive.device({ ...data(), library: [show(8)], ratings: [] });
  const a = first.session();
  const b = second.session();
  await Promise.all([a.start(), b.start()]);
  a.changed();
  await a.sync();
  assert.equal(drive.reads(), 0);
  return { drive, first, second, a, b };
}

type Sessions = Awaited<ReturnType<typeof twoSessions>>;

async function connectToSameFile({ first, second, a, b }: Sessions) {
  await a.connect(true);
  await b.connect(false);
  assert.equal(b.error, '');
  assert.equal(second.state.current.library.length, 2);
  await a.sync();
  assert.equal(first.state.current.library.length, 2);
}

async function editOffline({ drive, second, b }: Sessions) {
  drive.setOffline(true);
  second.state.current.library[0] = show(1, ['01', '02'], start + 1);
  second.state.current.ratings = [];
  await b.sync();
  assert.match(b.error, /Offline/);
  b.dispose();
  drive.setOffline(false);
}

async function retryOnRestart(sessions: Sessions) {
  const { drive, first, second, a } = sessions;
  first.state.current.preferences.prompt = false;
  await a.sync();
  drive.conflict();
  const reopened = second.session();
  sessions.b = reopened;
  await reopened.start();
  assert.equal(reopened.error, '');
  assert.equal(second.state.current.preferences.prompt, false);
  await a.sync();
  assert.deepEqual(first.state.current.library[0].watchedEpisodes, ['01', '02']);
  assert.deepEqual(first.state.current.ratings, []);
}

async function disconnectSecondSession({ drive, second, a, b }: Sessions) {
  const writes = drive.writes();
  await a.sync();
  await b.sync();
  assert.equal(drive.writes(), writes);
  await b.disconnect();
  assert.equal(second.saved.size, 0);
  const reads = drive.reads();
  second.state.current.library = [];
  b.changed();
  await b.sync();
  assert.equal(drive.reads(), reads);
  return writes;
}

async function checkDamagedFile({ drive, first, a }: Sessions, writes: number) {
  drive.setSource('broken');
  const before = first.state.current;
  await a.sync();
  assert.match(a.error, /invalid/);
  assert.equal(first.state.current, before);
  assert.equal(drive.writes(), writes);
}

test('two sessions merge, retry conflicts, recover offline edits after restart and stop on disconnect', async () => {
  const sessions = await twoSessions();
  await connectToSameFile(sessions);
  await editOffline(sessions);
  await retryOnRestart(sessions);
  const writes = await disconnectSecondSession(sessions);
  await checkDamagedFile(sessions, writes);
  sessions.a.dispose();
  sessions.b.dispose();
});

async function settle(...devices: { sync: ProfileSync }[]) {
  await flush(20);
  for (const { sync } of devices) assert.equal(sync.error, '');
}

async function pairDevices(phoneData: ProfileData = data()) {
  const home = new FakeHome();
  const desktop = home.device('desktop', data());
  const phone = home.device('phone', phoneData);
  await Promise.all([desktop.sync.start(), phone.sync.start()]);
  await desktop.sync.pair();
  return { home, desktop, phone };
}

type Devices = Awaited<ReturnType<typeof pairDevices>>;

async function linkedDevices() {
  const { desktop, phone } = await pairDevices();
  await phone.sync.join('code');
  await settle(desktop, phone);
  return { desktop, phone };
}

async function scanAndMerge({ desktop, phone }: Devices) {
  assert.equal(desktop.sync.pairing?.code, 'code');
  assert.equal(Boolean(desktop.sync.link), false);
  await phone.sync.scan();
  await settle(desktop, phone);
  assert.equal(desktop.sync.pairing, null);
  assert.equal(desktop.sync.link?.devices?.[0].id, 'phone');
  assert.equal(phone.sync.link?.devices?.[0].id, 'desktop');
  assert.equal(desktop.own.contents, phone.own.contents);
  assert.equal(desktop.state.current.library.length, 2);
  assert.equal(phone.state.current.library.length, 2);
  assert.equal(phone.state.current.ratings.length, 1);
}

async function pushWatchedEpisode({ desktop, phone }: Devices) {
  phone.state.current = { ...phone.state.current, library: [show(1, ['01', '02'], start + 1), show(8)] };
  await phone.sync.sync();
  await settle(desktop, phone);
  assert.deepEqual(desktop.state.current.library[0].watchedEpisodes, ['01', '02']);
  assert.ok(desktop.sync.devices.phone.at);
}

test('two linked devices merge, push changes directly and then stay quiet', async () => {
  const devices = await pairDevices({ ...data(), library: [show(8)], ratings: [] });
  const { home, desktop, phone } = devices;
  await scanAndMerge(devices);
  await pushWatchedEpisode(devices);
  const writes = home.writes();
  await desktop.sync.sync();
  await phone.sync.sync();
  await settle(desktop, phone);
  assert.equal(home.writes(), writes);
  desktop.sync.dispose();
  phone.sync.dispose();
});

test('a nearby pairing uses the same profile merge and ongoing sync as a scanned code', async () => {
  const devices = await pairDevices({ ...data(), library: [show(8)], ratings: [] });
  const { desktop, phone } = devices;
  await phone.sync.joinNearby({ session: 'current', peer: 'desktop' });
  await settle(desktop, phone);
  assert.equal(desktop.sync.pairing, null);
  assert.equal(desktop.sync.link?.devices?.[0].id, 'phone');
  assert.equal(phone.sync.link?.devices?.[0].id, 'desktop');
  assert.equal(desktop.own.contents, phone.own.contents);
  assert.equal(phone.state.current.library.length, 2);
  await pushWatchedEpisode(devices);
  desktop.sync.dispose();
  phone.sync.dispose();
});

test('closing a profile withdraws the offer even when the code is still being prepared', async () => {
  const home = new FakeHome();
  const { sync } = home.device('desktop', data());
  const pending = Promise.withResolvers<void>();
  home.waitFor(pending.promise);
  await sync.start();
  const pairing = sync.pair();
  await flush(1);
  sync.dispose();
  pending.resolve();
  await pairing;
  await flush(1);
  assert.equal(home.offered(), false);
  assert.equal(sync.pairing, null);
});

async function makeOfflineChanges({ desktop, phone }: Awaited<ReturnType<typeof linkedDevices>>) {
  phone.own.online = false;
  desktop.state.current = { ...desktop.state.current, ratings: [] };
  phone.state.current = { ...phone.state.current, library: [show(1, ['01', '03'], start + 5)] };
  await desktop.sync.sync();
  await phone.sync.sync();
  assert.match(desktop.sync.devices.phone.error!, /Not reachable/);
  assert.equal(desktop.sync.error, '');
  const dials = desktop.own.dials;
  await desktop.sync.sync(false);
  assert.equal(desktop.own.dials, dials);
}

test('an unreachable device keeps offline edits until it returns and is not dialed for every change', async () => {
  const { desktop, phone } = await linkedDevices();
  await makeOfflineChanges({ desktop, phone });
  phone.own.online = true;
  await phone.sync.sync();
  await settle(desktop, phone);
  assert.deepEqual(phone.state.current.ratings, []);
  assert.deepEqual(desktop.state.current.library[0].watchedEpisodes, ['01', '03']);
  desktop.sync.dispose();
  phone.sync.dispose();
});

function unreadableLibrary(phone: Devices['phone']) {
  phone.sync.dispose();
  const events: string[] = [];
  const reopened = new ProfileSync({
    call: phone.call, channel: () => ({ onmessage: () => undefined }), journal: phone.journal,
    snapshot: () => { throw new Error('Check your local library'); }, apply: () => assert.fail('Nothing may be applied'),
    onDeviceEvent: (event) => events.push(String(event.type))
  });
  return { reopened, events };
}

test('a local library that cannot be read is reported but does not stop device events', async () => {
  const { desktop, phone } = await linkedDevices();
  const { reopened, events } = unreadableLibrary(phone);
  const { contents } = phone.own;
  await reopened.start();
  assert.equal(reopened.listening, true);
  assert.equal(reopened.error, 'Check your local library');
  phone.own.channel?.onmessage({ type: 'joinAsked', device: 'desktop' });
  assert.deepEqual(events, ['joinAsked']);
  assert.equal(phone.own.contents, contents);
  desktop.sync.dispose();
  reopened.dispose();
});

function failedListener(phone: Devices['phone']) {
  phone.sync.dispose();
  phone.own.listenError = 'No endpoint';
  return new ProfileSync({
    call: phone.call,
    channel: () => ({ onmessage: () => undefined }), journal: phone.journal,
    snapshot: () => ({ ...data(), ratings: [] }), apply: () => undefined
  });
}

test('a failed listener is still reported after the local profile was exchanged', async () => {
  const { desktop, phone } = await linkedDevices();
  const reopened = failedListener(phone);
  const { writes } = phone.own;
  await reopened.start();
  assert.equal(reopened.error, 'No endpoint');
  assert.equal(phone.own.writes, writes + 1);
  desktop.sync.dispose();
  reopened.dispose();
});

test('removing the last device ends the link and keeps the local profile', async () => {
  const { desktop, phone } = await linkedDevices();
  const before = desktop.state.current;
  await desktop.sync.removeDevice('phone');
  assert.equal(desktop.sync.link, null);
  assert.equal(desktop.saved.size, 0);
  assert.equal(desktop.state.current, before);
  await phone.sync.sync();
  assert.match(phone.sync.devices.desktop.error!, /Not reachable/);
  desktop.sync.dispose();
  phone.sync.dispose();
});

async function stopDelayedPairing(home: FakeHome, sync: ProfileSync) {
  const relay = Promise.withResolvers<void>();
  home.waitFor(relay.promise);
  const pending = sync.pair();
  await flush(1);
  assert.equal(home.offered(), true);
  const stopped = sync.stopPairing();
  relay.resolve();
  await pending;
  assert.equal(sync.pairing, null);
  await stopped;
  assert.equal(home.offered(), false);
}

test('leaving settings before the code arrives withdraws it', async () => {
  const home = new FakeHome();
  const { sync } = home.device('desktop', data());
  await sync.start();
  await stopDelayedPairing(home, sync);
  await sync.pair();
  assert.equal(home.offered(), true);
  await sync.stopPairing();
  assert.equal(home.offered(), false);
  sync.dispose();
});

test('friends merge between devices, removals win over older copies and relay changes stay quiet', () => {
  const { alice, mika, jo } = PREVIEW_PEOPLE;
  const initial = captureProfile(undefined, { ...data(), friends: [alice] }, id, desktop, start);
  const one = captureProfile(initial, { ...data(), friends: [mika] }, id, desktop, start + 1);
  const two = captureProfile(initial, { ...data(), friends: [alice, jo] }, id, phone, start + 2);
  const merged = mergeProfiles(one, two);
  assert.deepEqual(merged, mergeProfiles(two, one));
  const names = materializeProfile(parseProfile(serializeProfile(merged), id), []).friends?.map(({ name }) => name);
  assert.deepEqual(names?.sort(), ['Jo', 'Mika']);
  const renamed = { ...data(), friends: [{ ...mika, name: 'Renamed' }, jo] };
  assert.deepEqual(captureProfile(merged, renamed, id, phone, start + 3), merged);
  assert.throws(() => parseProfile(JSON.stringify({ ...merged, friends: [{ ...merged.friends![0], key: 'x' }] }), id));
});

test('a device that does not know its friends yet or runs an older version removes nobody', () => {
  const { alice } = PREVIEW_PEOPLE;
  const known = captureProfile(undefined, { ...data(), friends: [alice] }, id, desktop, start);
  assert.deepEqual(captureProfile(known, data(), id, phone, start + 1), known);
  const older = captureProfile(undefined, data(), id, phone, start + 1);
  assert.equal('friends' in older, false);
  assert.deepEqual(materializeProfile(mergeProfiles(known, older), []).friends, [alice]);
});

test('an empty provider order never replaces a saved one', () => {
  const torrentProviders = [{ id: 'second', enabled: true }, { id: 'index', enabled: false }];
  const saved = data();
  saved.preferences.torrentProviders = torrentProviders;
  const known = captureProfile(undefined, saved, id, desktop, start);
  const fresh = captureProfile(undefined, data(), id, phone, start + 1);
  const merged = mergeProfiles(known, fresh);
  assert.deepEqual(merged, mergeProfiles(fresh, known));
  assert.deepEqual(materializeProfile(merged, []).preferences.torrentProviders, torrentProviders);
});

test('a synced profile drops images on private hosts', () => {
  const local = data();
  local.library[0].imageUrl = 'https://192.168.1.1/a.jpg';
  local.library[0].bannerImageUrl = 'https://[::1]/a.jpg';
  const doc = captureProfile(undefined, local, id, phone, start);
  assert.doesNotMatch(serializeProfile(doc), /192\.168|::1/);
});
