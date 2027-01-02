import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { LibraryEntry } from '$lib/library/types';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import { DeviceStatus, POSITION_GRACE, syncSummary } from '$lib/sync/device-status.svelte';
import { profilePreferences, type ProfileData } from '$lib/sync/profile';
import { settle } from '../room/room-fakes.ts';
import { FakeHome } from './profile-fakes.ts';

const DAY = Date.UTC(2026, 8, 24);
const REVIEW = 500;
type Device = ReturnType<FakeHome['device']>;

function show(patch: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    anilistId: 1, title: 'Show', slug: 'show', imageUrl: '', availableEpisodes: ['01', '02', '03'], episodeCount: 3,
    following: true, watchedEpisodes: [], addedAt: new Date(DAY).toISOString(), updatedAt: new Date(DAY).toISOString(), ...patch
  };
}

function data(): ProfileData {
  return { library: [show()], ratings: [], preferences: profilePreferences(DEFAULT_SETTINGS, true) };
}

async function link(joining: Device, offering: Device) {
  await offering.sync.pair();
  await joining.sync.join('code');
  await settle(30);
}

async function devices(t: TestContext, ...names: string[]): Promise<Device[]> {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: DAY + 1_000 });
  const home = new FakeHome();
  const all = names.map((name) => home.device(name, data()));
  t.after(() => all.forEach(({ sync }) => sync.dispose()));
  for (const { sync } of all) await sync.start();
  for (const other of all.slice(1)) await link(other, all[0]);
  for (const device of [...all, ...all]) await sync(device);
  return all;
}

async function sync({ sync }: Device) {
  await sync.sync();
  await settle(30);
}

function edit({ state, sync }: Device, patch: Partial<LibraryEntry>) {
  const updatedAt = new Date(Date.now()).toISOString();
  state.current = { ...state.current, library: [{ ...state.current.library[0], updatedAt, ...patch }] };
  sync.changed();
}

const resume = (position: number) => ({ resumePoint: { episode: '03', position, updatedAt: new Date(DAY + position).toISOString() } });
const states = ({ sync }: Device) => Object.fromEntries(Object.entries(sync.devices).map(([id, { state }]) => [id, state]));
const watched = ({ state }: Device) => state.current.library[0].watchedEpisodes;

function summary({ sync }: Device, offline: string[] = []) {
  return syncSummary(Object.entries(sync.devices).map(([name, status]) => ({ name, status, offline: offline.includes(name) })));
}

test('a change waits until the other device has it, and both then agree', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  assert.deepEqual([states(pc), states(phone)], [{ phone: 'current' }, { pc: 'current' }]);
  edit(pc, { watchedEpisodes: ['01'] });
  t.mock.timers.tick(REVIEW);
  assert.deepEqual(states(pc), { phone: 'waiting' });
  await sync(pc);
  assert.deepEqual([states(pc), states(phone)], [{ phone: 'current' }, { pc: 'current' }]);
  assert.equal(summary(pc), 'All devices are up to date');
});

test('episodes watched on two devices both count on both', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  edit(pc, { watchedEpisodes: ['01'] });
  edit(phone, { watchedEpisodes: ['02'] });
  await sync(pc);
  assert.deepEqual([watched(pc), watched(phone)], [['01', '02'], ['01', '02']]);
  assert.deepEqual([states(pc), states(phone)], [{ phone: 'current' }, { pc: 'current' }]);
});

test('an offline device keeps its last known time, and a change for it waits', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  const { at } = pc.sync.devices.phone;
  phone.own.online = false;
  t.mock.timers.tick(60_000);
  await sync(pc);
  assert.deepEqual([states(pc), pc.sync.devices.phone.at], [{ phone: 'current' }, at]);
  assert.match(summary(pc), /^All devices were up to date at /);
  edit(pc, { following: false });
  await sync(pc);
  assert.deepEqual([states(pc), summary(pc)], [{ phone: 'waiting' }, 'Not up to date yet: phone']);
  phone.own.online = true;
  await sync(pc);
  assert.deepEqual(states(pc), { phone: 'current' });
});

test('a change taken back before the offline device saw it no longer waits', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  phone.own.online = false;
  edit(pc, { following: false });
  t.mock.timers.tick(REVIEW);
  assert.deepEqual(states(pc), { phone: 'waiting' });
  pc.state.current = { ...pc.state.current, library: [show()] };
  pc.sync.changed();
  t.mock.timers.tick(REVIEW);
  assert.deepEqual(states(pc), { phone: 'current' });
});

test('an exchange that fails is reported until the next one succeeds', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  const { contents } = phone.own;
  phone.own.contents = 'broken';
  await sync(pc);
  assert.deepEqual([states(pc), summary(pc)], [{ phone: 'failed' }, 'Not up to date yet: phone']);
  assert.ok(pc.sync.devices.phone.error);
  phone.own.contents = contents;
  await sync(pc);
  assert.deepEqual([states(pc), pc.sync.devices.phone.error], [{ phone: 'current' }, '']);
});

test('an edit made while an exchange runs still waits afterwards', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  const write = phone.own.write.bind(phone.own);
  phone.own.write = (args) => {
    if (args.device) edit(pc, { watchedEpisodes: ['01', '02'] });
    return write(args);
  };
  edit(pc, { watchedEpisodes: ['01'] });
  await pc.sync.sync();
  assert.deepEqual(states(pc), { phone: 'waiting' });
  phone.own.write = write;
  await sync(pc);
  assert.deepEqual([watched(phone), states(pc)], [['01', '02'], { phone: 'current' }]);
});

test('a change received from one device waits for the third until that has it', async (t) => {
  const [pc, phone, tv] = await devices(t, 'pc', 'phone', 'tv');
  assert.deepEqual([states(pc), summary(pc)], [{ phone: 'current', tv: 'current' }, 'All devices are up to date']);
  tv.own.online = false;
  edit(phone, { watchedEpisodes: ['01'] });
  await sync(phone);
  assert.deepEqual([watched(pc), states(pc)], [['01'], { phone: 'current', tv: 'waiting' }]);
  assert.equal(summary(pc), 'Not up to date yet: tv');
  tv.own.online = true;
  await sync(pc);
  assert.deepEqual([watched(tv), states(pc)], [['01'], { phone: 'current', tv: 'current' }]);
});

test('a playback position only counts as waiting once it stays behind', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  for (const position of [20, 30]) {
    edit(pc, resume(position));
    t.mock.timers.tick(10_000);
    assert.deepEqual(states(pc), { phone: 'current' });
    await sync(pc);
  }
  phone.own.online = false;
  edit(pc, resume(40));
  t.mock.timers.tick(REVIEW);
  assert.deepEqual(states(pc), { phone: 'current' });
  t.mock.timers.tick(POSITION_GRACE);
  assert.deepEqual(states(pc), { phone: 'waiting' });
});

test('only an exchange that takes a while shows as syncing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: DAY });
  const status = new DeviceStatus();
  assert.equal(status.state, 'first');
  status.begin();
  t.mock.timers.tick(999);
  assert.equal(status.state, 'first');
  t.mock.timers.tick(1);
  assert.equal(status.state, 'syncing');
  status.finish({ contents: '', edits: '' });
  status.begin();
  t.mock.timers.tick(4_999);
  assert.equal(status.state, 'current');
  status.dispose();
});

test('a linked device that was never reached waits for its first sync', async (t) => {
  const [pc, phone] = await devices(t, 'pc', 'phone');
  phone.own.online = false;
  pc.sync.dispose();
  const reopened = pc.session();
  t.after(() => reopened.dispose());
  await reopened.start();
  assert.equal(reopened.devices.phone.state, 'first');
  assert.match(reopened.devices.phone.error, /Not reachable/);
});
