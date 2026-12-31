import assert from 'node:assert/strict';
import test from 'node:test';
import type { LibraryEntry } from '$lib/library/types';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import { profilePreferences, type ProfileData } from '$lib/sync/profile';
import { settle as flush } from '../room/room-fakes.ts';
import { FakeHome } from './profile-fakes.ts';

const DAY = Date.UTC(2026, 8, 24);

function show(index: number, watchedEpisodes: string[] = [], time = DAY): LibraryEntry {
  return {
    anilistId: index, title: 'Show ' + index, slug: 'show-' + index, imageUrl: '',
    availableEpisodes: ['01', '02'], episodeCount: 2, following: true, watchedEpisodes,
    addedAt: new Date(DAY).toISOString(), updatedAt: new Date(time).toISOString()
  };
}

function data(...library: LibraryEntry[]): ProfileData {
  return { library, ratings: [], preferences: profilePreferences(DEFAULT_SETTINGS, true) };
}

type Device = ReturnType<FakeHome['device']> & { asked: string[] };

async function device(home: FakeHome, name: string, library: LibraryEntry): Promise<Device> {
  const asked: string[] = [];
  const machine = home.device(name, data(library), ({ id }) => asked.push(id));
  await machine.sync.start();
  return Object.assign(machine, { asked });
}

async function redeem(joining: Device, offering: Device) {
  await offering.sync.pair();
  await joining.sync.join('code');
  await flush(30);
}

async function group(home: FakeHome, names: [string, string], index: number) {
  const pc = await device(home, names[0], show(index));
  const phone = await device(home, names[1], show(index + 1));
  await redeem(phone, pc);
  return { pc, phone };
}

const shows = ({ state }: Device) => state.current.library.map(({ anilistId }) => anilistId).sort();
const links = ({ sync }: Device) => sync.link?.devices?.map(({ id }) => id);

function dispose(...devices: Device[]) {
  for (const { sync } of devices) {
    assert.equal(sync.error, '');
    sync.dispose();
  }
}

async function addTelevision() {
  const home = new FakeHome();
  const { pc, phone } = await group(home, ['pc', 'phone'], 1);
  const tv = await device(home, 'tv', show(3));
  await redeem(phone, tv);
  await phone.sync.sync();
  await flush(30);
  return { pc, phone, tv, home };
}

test('a new TV that shows a code joins the group of the phone that redeems it', async () => {
  const { pc, phone, tv } = await addTelevision();
  assert.equal(tv.sync.link?.id, pc.sync.link?.id);
  assert.deepEqual([links(pc), links(phone), links(tv)], [['phone', 'tv'], ['pc', 'tv'], ['phone', 'pc']]);
  for (const machine of [pc, phone, tv]) assert.deepEqual(shows(machine), [1, 2, 3]);
  assert.deepEqual([phone.asked, tv.asked], [['pc', 'tv'], ['phone']]);
  assert.equal(tv.sync.pairing, null);
  dispose(pc, phone, tv);
});

async function watch(machine: Device, phone: Device, index: number) {
  const library = machine.state.current.library.map((entry) =>
    entry.anilistId === index ? show(index, ['01'], DAY + index) : entry);
  machine.state.current = { ...machine.state.current, library };
  await machine.sync.sync();
  await phone.sync.sync();
  await flush(30);
}

test('later changes on the TV and the PC reach all three through the phone', async () => {
  const { pc, phone, tv } = await addTelevision();
  await watch(tv, phone, 1);
  await watch(pc, phone, 3);
  for (const { state } of [pc, phone, tv]) {
    const watched = state.current.library.filter(({ watchedEpisodes }) => watchedEpisodes.length);
    assert.deepEqual(watched.map(({ anilistId }) => anilistId).sort(), [1, 3]);
  }
  dispose(pc, phone, tv);
});

test('the PC and the TV sync without the phone that linked them', async () => {
  const { pc, phone, tv } = await addTelevision();
  phone.own.online = false;
  tv.state.current = data(show(1, ['01'], DAY + 1), show(2), show(3));
  await tv.sync.sync();
  await flush(30);
  assert.deepEqual(pc.state.current.library.find(({ anilistId }) => anilistId === 1)?.watchedEpisodes, ['01']);
  dispose(pc, phone, tv);
});

test('removing a device on one device removes it on the others', async () => {
  const { pc, phone, tv } = await addTelevision();
  await pc.sync.removeDevice('tv');
  await flush(30);
  await phone.sync.sync();
  assert.deepEqual([links(pc), links(phone)], [['phone'], ['pc']]);
  await tv.sync.sync();
  await flush(30);
  assert.equal(tv.sync.link, null);
  assert.match(tv.sync.nearby.message, /removed from your linked devices/);
  assert.deepEqual(shows(tv), [1, 2, 3]);
  dispose(pc, phone, tv);
});

test('a list that changes while pairing waits is kept and the new device is still reported', async () => {
  const { pc, phone, tv, home } = await addTelevision();
  const tablet = await device(home, 'tablet', show(4));
  await tablet.sync.pair();
  const joined = phone.sync.join('code');
  phone.own.channel?.onmessage({ type: 'grouped' });
  await joined;
  await flush(30);
  assert.deepEqual(phone.asked, ['pc', 'tv', 'tablet']);
  assert.deepEqual(links(phone), ['pc', 'tv', 'tablet']);
  dispose(pc, phone, tv, tablet);
});

test('an unreachable device is tried after the others and loses its error once removed', async () => {
  const { pc, phone, tv } = await addTelevision();
  tv.own.online = false;
  await phone.sync.sync();
  assert.match(phone.sync.devices.tv.error!, /Not reachable/);
  await phone.sync.removeDevice('tv');
  assert.deepEqual(Object.keys(phone.sync.devices), ['pc']);
  dispose(pc, phone, tv);
});

test('the ratings of the group win over those of the TV that joins', async () => {
  const home = new FakeHome();
  const { pc, phone } = await group(home, ['pc', 'phone'], 1);
  const tv = await device(home, 'tv', show(3));
  const rate = (score: number) => [{ anilistId: 7, title: 'Rated', score }];
  phone.state.current = { ...phone.state.current, ratings: rate(9) };
  await phone.sync.sync();
  tv.state.current = { ...tv.state.current, ratings: rate(2) };
  await redeem(phone, tv);
  for (const { state } of [phone, tv]) assert.equal(state.current.ratings[0].score, 9);
  dispose(pc, phone, tv);
});

test('two devices of one group link directly without a duplicate', async () => {
  const { pc, phone, tv } = await addTelevision();
  await redeem(pc, tv);
  await redeem(tv, pc);
  assert.deepEqual([links(pc), links(tv)], [['phone', 'tv'], ['phone', 'pc']]);
  assert.deepEqual([pc.asked, tv.asked], [['phone'], ['phone']]);
  dispose(pc, phone, tv);
});

test('two groups stay apart and both devices say why', async () => {
  const home = new FakeHome();
  const one = await group(home, ['pc', 'phone'], 1);
  const two = await group(home, ['laptop', 'tablet'], 5);
  await redeem(one.phone, two.phone);
  for (const { sync } of [one.phone, two.phone]) assert.match(sync.nearby.message, /already belong to another group/);
  assert.equal(two.phone.sync.pairing, null);
  assert.deepEqual([links(one.phone), links(two.phone)], [['pc'], ['laptop']]);
  assert.deepEqual([shows(one.phone), shows(two.phone)], [[1, 2], [5, 6]]);
  for (const { sync } of [one.pc, one.phone, two.pc, two.phone]) sync.dispose();
});
