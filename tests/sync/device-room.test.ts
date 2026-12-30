import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_PEOPLE } from '$lib/backend/preview/social';
import { BLOCK_LIFT_MS, JOIN_RETRY_MS } from '$lib/sync/device-join.svelte';
import { friendId } from '$lib/social/codes';
import type { FakeDevice } from './device-fakes.svelte.ts';
import { activeRoom, gate, link, other, setup, type DeviceRoom } from './device-room-fixture.ts';
import { media, settle } from '../room/room-fakes.ts';

const { self, jo } = PREVIEW_PEOPLE;

async function playInOwnRoom({ pc, phone, pass }: DeviceRoom) {
  assert.equal(phone.room.idleHost, true);
  await pc.play(link, 100);
  await pass(3_000);
  assert.equal(pc.room.idleHost, true);
  assert.equal(phone.handoff.offer?.room, false);
  assert.equal(phone.handoff.offer?.roomName, pc.room.hostName);
  assert.equal(phone.asks, 0);
}

async function joinWithoutPausing({ pc, phone, friend, pass }: DeviceRoom) {
  await friend.together.join(pc.room.invite);
  let paused = 0;
  await pass(4_000);
  assert.equal(pc.room.roomState?.playing, true);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.room.selfId, 0);
  for (let step = 0; step < 100; step += 1) {
    if (!pc.room.roomState?.playing || friend.local.paused) paused += 1;
    await pass(100);
  }
  assert.equal(paused, 0);
}

function checkHostDevice({ pc, phone, friend, near }: DeviceRoom) {
  assert.equal(phone.playing?.slug, link.slug);
  assert.equal(phone.local.paused, false);
  near(phone);
  near(friend);
  assert.equal(phone.loads.length, 1);
  assert.ok(phone.position > 105);
  assert.deepEqual(friend.room.roster.map(({ id, host }) => [id, host]), [[0, true], [1, false]]);
  assert.equal(pc.notices.some((text) => text === 'Phone joined your room.'), false);
  assert.ok(pc.notices.includes('Alice joined your room.'));
}

async function playNextEpisodes({ pc, phone, friend, pass, near }: DeviceRoom) {
  await pass(12_000);
  await pc.play(media('02'));
  await pass(4_000);
  await pc.play(media('03'));
  await pass(4_000);
  for (const device of [pc, phone, friend]) {
    assert.equal(device.playing?.episode, '03');
    assert.equal(device.local.paused, false);
  }
  near(phone);
  assert.deepEqual([pc.loads.length, phone.loads.length], [3, 3]);
}

async function stallPhone({ pc, phone, pass }: DeviceRoom) {
  phone.stall();
  await pass(1_000);
  assert.equal(pc.room.roomState?.playing, false);
  assert.equal(pc.room.canPlayAnyway, true);
  phone.recover();
  await pass(2_000);
  assert.equal(pc.room.roomState?.playing, true);
}

test('a phone in its own idle room follows the room its computer hosts', async (t) => {
  const room = await setup(t);
  await playInOwnRoom(room);
  await joinWithoutPausing(room);
  checkHostDevice(room);
  await playNextEpisodes(room);
  await stallPhone(room);
  const { pc, phone, pass } = room;
  await phone.together.leave();
  await pass(60_000);
  assert.equal(phone.room.idleHost, true);
  assert.equal(phone.asks, 1);
  assert.equal(pc.room.roomState?.playing, true);
  assert.equal(phone.handoff.offer?.room, true);
});

test('a linked phone waits until device management and TV pairing close before following a room', async t => {
  const { pc, phone, friend, pass } = await setup(t);
  phone.together.panel = 'devices';
  await pc.play(link, 100);
  await friend.together.join(pc.room.invite);
  await pass(5_000);
  assert.equal(phone.handoff.offer?.room, true);
  assert.equal(phone.asks, 0);
  phone.together.panel = 'tv';
  await pass(3_000);
  assert.equal(phone.asks, 0);
  phone.together.close();
  await pass(5_000);
  assert.equal(phone.room.role, 'guest');
});

test('a linked phone joins a paused desktop alone at the same time and stays paused', async t => {
  const { pc, phone, openPhone, pass, near, target } = await setup(t, { open: false });
  await pc.play(link, 120);
  await pass(3_000);
  pc.pause();
  await openPhone();
  assert.equal(phone.handoff.offer?.roomName, pc.room.hostName);
  phone.join.joinNow(target);
  await pass(8_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.room.hostName, pc.room.hostName);
  assert.ok(phone.local.paused && pc.local.paused);
  near(phone);
  assert.equal(pc.room.wantsPlay, false);
});

async function continueWithoutFriend({ pc, phone, friend, pass, near }: DeviceRoom) {
  await friend.together.leave();
  await pass(40_000);
  assert.equal(pc.room.idleHost, false);
  assert.equal(pc.room.roster.length, 1);
  assert.equal(pc.local.paused, false);
  near(phone);
  await pc.play(media('02'));
  await pass(4_000);
  assert.equal(phone.playing?.episode, '02');
  near(phone);
}

async function restartPlayback({ pc, phone, pass, near }: DeviceRoom) {
  pc.room.stop();
  await pass(1_000);
  assert.equal(pc.playing, null);
  assert.equal(phone.playing, null);
  assert.equal(pc.room.idleHost, false);
  await pc.play(media('03'));
  await pass(4_000);
  near(phone);
}

test('the room plays on for both devices after the last friend leaves', async (t) => {
  const room = await activeRoom(t);
  const { pc, phone, pass } = room;
  await continueWithoutFriend(room);
  await restartPlayback(room);
  await phone.together.leave();
  await pass(1_000);
  assert.equal(pc.room.idleHost, true);
  assert.equal(pc.local.paused, false);
  assert.equal(phone.handoff.offer?.room, false);
});

async function checkHostAbsence(room: DeviceRoom, leave: () => void, back: () => void) {
  const { pc, phone, friend, pass } = room;
  leave();
  await pass(1_000);
  assert.equal(pc.room.roomState?.playing, false);
  phone.room.play();
  await pass(1_000);
  for (const device of [pc, phone, friend]) assert.equal(device.local.paused, true);
  back();
  phone.room.play();
  await pass(2_000);
  for (const device of [pc, phone, friend]) assert.equal(device.local.paused, false);
}

test('the room pauses when the computer leaves the player or is minimised, also with the phone in it', async (t) => {
  const room = await activeRoom(t);
  const { pc, pass } = room;
  await pass(12_000);
  for (const [leave, back] of [
    [() => { pc.hidden = true; }, () => { pc.hidden = false; }],
    [() => { pc.inPlayer = false; }, () => { pc.inPlayer = true; }]
  ]) {
    await checkHostAbsence(room, leave, back);
  }
});

test('a phone that opens while the room is already playing joins it', async (t) => {
  const { phone, pc, pass, near, startRoom, openPhone } = await setup(t, { open: false });
  await startRoom();
  await openPhone();
  await pass(5_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(pc.room.roomState?.playing, true);
  near(phone);
});

test('the room replaces the paused video of the phone, but never a playing one', async (t) => {
  const { phone, pass, near, startRoom } = await setup(t);
  await phone.play(other, 300);
  await pass(3_000);
  await startRoom();
  assert.equal(phone.asks, 0);
  assert.equal(phone.playing?.slug, other.slug);
  phone.pause();
  await pass(5_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.playing?.slug, link.slug);
  assert.deepEqual(phone.loads.map((load) => load.split('/')[0]), [other.slug, link.slug]);
  near(phone);
});

test('a room that is paused near the end can still be joined', async (t) => {
  const { pc, phone, friend, pass } = await setup(t);
  phone.trailer = true;
  await pc.play(link, 1_302);
  await pass(3_000);
  pc.pause();
  await friend.together.join(pc.room.invite);
  await pass(5_000);
  assert.equal(phone.handoff.offer?.room, true);
  phone.trailer = false;
  await pass(5_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.local.paused, true);
  assert.ok(Math.abs(phone.position - pc.position) < 0.5);
});

test('the phone comes back after its computer was unreachable for a minute', async (t) => {
  const { pc, phone, pass, near, startRoom } = await setup(t);
  await startRoom();
  pc.offline = true;
  phone.loseConnection();
  await pass(60_000);
  assert.equal(phone.room.idleHost, true);
  assert.equal(phone.playing?.slug, link.slug);
  pc.offline = false;
  await pass(95_000);
  assert.equal(phone.room.role, 'guest');
  near(phone);
});

test('the phone follows into a new room forty seconds after the first one ended', async (t) => {
  const { pc, phone, friend, pass, near } = await activeRoom(t);
  await pc.together.leave();
  await pass(1_000);
  assert.notEqual(phone.room.role, 'guest');
  assert.equal(phone.playing?.slug, link.slug);
  await pass(39_000);
  await pc.together.goOnline();
  await friend.together.join(pc.room.invite);
  await pc.play(media('02'));
  await pass(40_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.playing?.episode, '02');
  near(phone);
});

test('a report that arrives while the own room still opens is not lost', async (t) => {
  const { opened, open } = gate();
  const { network, pc, phone, startRoom, pass } = await setup(t);
  await phone.together.leave();
  network.hosting = opened;
  void phone.together.goOnline();
  await settle();
  assert.equal(phone.room.role, 'connecting');
  await startRoom();
  assert.equal(phone.asks, 0);
  assert.equal(pc.room.active, true);
  open();
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
});

test('a pass that arrives while the own room opens is used once that settles', async (t) => {
  const { opened, open } = gate();
  const { network, phone, startRoom, pass, target } = await setup(t, { android: false });
  await startRoom();
  await phone.together.leave();
  network.hosting = opened;
  void phone.together.goOnline();
  phone.join.joinNow(target);
  await pass(100);
  assert.equal(phone.joins, 0);
  open();
  await pass(100);
  assert.equal(phone.room.role, 'guest');
});

const busy: Array<[string, (phone: FakeDevice) => unknown, (phone: FakeDevice) => unknown]> = [
  ['shows a trailer', (phone) => { phone.trailer = true; }, (phone) => { phone.trailer = false; }],
  ['is hidden', (phone) => { phone.hidden = true; }, (phone) => { phone.hidden = false; }],
  ['plays its own video', (phone) => phone.play(other), (phone) => phone.pause()],
  ['waits for invited friends', (phone) => { phone.together.waiting = 'Sintel'; }, (phone) => { phone.together.waiting = ''; }]
];
for (const [name, occupy, free] of busy) {
  test(`a phone that ${name} is left alone until it is free`, async (t) => {
    const { phone, startRoom, pass } = await setup(t);
    await occupy(phone);
    await startRoom();
    assert.equal(phone.asks, 0);
    free(phone);
    await pass(1_000);
    assert.equal(phone.room.role, 'guest');
  });
}

test('a computer only joins after a tap', async (t) => {
  const { phone, startRoom, pass, target } = await setup(t, { android: false });
  await startRoom();
  assert.equal(phone.asks, 0);
  assert.equal(phone.handoff.offer?.room, true);
  phone.join.joinNow(target);
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
});

async function changeVideoWhileBlocked({ pc, phone, pass }: DeviceRoom) {
  const { asks } = phone;
  await pass(JOIN_RETRY_MS * 2);
  pc.room.stop();
  await pass(1_000);
  assert.equal(phone.handoff.offers.length, 0);
  await pc.play(media('02'));
  await pass(JOIN_RETRY_MS * 2);
  assert.equal(phone.asks, asks);
  assert.notEqual(phone.room.role, 'guest');
  assert.equal(phone.handoff.offer?.room, true);
}

const refusals: Array<[string, (room: DeviceRoom) => Promise<unknown>]> = [
  ['leaving', async ({ phone, startRoom }) => { await startRoom(); await phone.together.leave(); }],
  ['a dismissal', async ({ phone, pc, startRoom }) => {
    phone.trailer = true;
    await startRoom();
    phone.join.dismiss(pc.id);
    phone.trailer = false;
  }]
];
for (const [name, refuse] of refusals) {
  test(`after ${name} the phone waits until the computer played outside a room`, async (t) => {
    const room = await setup(t);
    const { pc, phone, friend, pass } = room;
    await refuse(room);
    await changeVideoWhileBlocked(room);
    await friend.together.leave();
    await pass(1_000);
    assert.equal(phone.handoff.offer?.room, false);
    await friend.together.join(pc.room.invite);
    await pass(5_000);
    assert.equal(phone.room.role, 'guest');
  });
}

test('closing the bar of a video outside a room does not stop a later join', async (t) => {
  const { pc, phone, friend, pass } = await setup(t);
  await pc.play(link);
  await pass(3_000);
  phone.join.dismiss(pc.id);
  await friend.together.join(pc.room.invite);
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
});

test('a tap on Join here too joins again after leaving', async (t) => {
  const { phone, startRoom, pass, target } = await setup(t);
  await startRoom();
  await phone.together.leave();
  await pass(1_000);
  phone.join.joinNow(target);
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
  await phone.together.leave();
  await pass(60_000);
  assert.equal(phone.room.idleHost, true);
});

test('a phone the host removed does not come back by itself', async (t) => {
  const { network, pc, phone, friend, pass } = await setup(t);
  phone.link(friend);
  friend.link(phone);
  await friend.together.join(pc.room.invite);
  await pc.play(link);
  await pass(5_000);
  assert.equal(phone.room.selfId, 1);
  assert.equal(network.rooms.get(pc.id)?.peers.length, 2);
  await pc.room.remove(1);
  await pass(JOIN_RETRY_MS * 2);
  assert.notEqual(phone.room.role, 'guest');
  assert.equal(phone.joins, 1);
});

test('leaving a room a second device joined through this one is not undone by that device', async (t) => {
  const { pc, phone, friend, pass } = await setup(t);
  await phone.together.join(pc.room.invite);
  phone.link(friend);
  friend.link(phone);
  await pc.play(link);
  await pass(5_000);
  friend.join.joinNow({ id: phone.id, name: 'Phone' });
  await pass(5_000);
  assert.equal(friend.room.selfId, 1);
  await phone.together.leave();
  await pass(JOIN_RETRY_MS * 2);
  assert.equal(phone.asks, 0);
  assert.equal(phone.room.role, 'host');
});

async function stayOutAcrossVideos({ pc, phone, pass }: DeviceRoom) {
  await phone.together.leave();
  for (const episode of ['02', '03']) {
    pc.room.stop();
    await pass(BLOCK_LIFT_MS / 2);
    await pc.play(media(episode));
    await pass(BLOCK_LIFT_MS);
  }
  assert.equal(phone.asks, 1);
}

async function stayOutWhileOffline({ pc, phone, pass }: DeviceRoom) {
  pc.offline = true;
  await pass(BLOCK_LIFT_MS * 2);
  pc.offline = false;
  await pass(70_000);
  assert.equal(phone.asks, 1);
}

test('a manual leave is respected across videos and lifts once the computer has been out of a room for two minutes', async (t) => {
  const room = await activeRoom(t);
  const { pc, phone, friend, pass } = room;
  await stayOutAcrossVideos(room);
  await stayOutWhileOffline(room);
  pc.room.stop();
  await pc.together.leave();
  await pass(BLOCK_LIFT_MS + 1_000);
  await pc.together.goOnline();
  await friend.together.join(pc.room.invite);
  await pc.play(media('04'));
  await pass(5_000);
  assert.equal(phone.room.role, 'guest');
});

test('a failed join is tried again after thirty seconds without opening the room panel', async (t) => {
  const { phone, startRoom, pass } = await setup(t);
  phone.joinError = 'The room is full.';
  await startRoom();
  assert.equal(phone.joins, 1);
  assert.equal(phone.room.idleHost, true);
  assert.equal(phone.together.panel, null);
  assert.equal(phone.room.error, '');
  phone.joinError = '';
  await pass(JOIN_RETRY_MS - 11_000);
  assert.equal(phone.joins, 1);
  await pass(5_000);
  assert.equal(phone.joins, 2);
  assert.equal(phone.room.role, 'guest');
});

test('a failed join after a tap shows the error', async (t) => {
  const { phone, startRoom, pass, target } = await setup(t, { android: false });
  await startRoom();
  phone.joinError = 'The room is full.';
  phone.join.joinNow(target);
  await pass(1_000);
  assert.equal(phone.together.panel, 'room');
  assert.equal(phone.room.error, 'The room is full.');
  await pass(JOIN_RETRY_MS * 2);
  assert.equal(phone.joins, 1);
});

async function retryLostConnection({ phone, pass }: DeviceRoom) {
  phone.askFails = true;
  phone.loseConnection();
  await pass(JOIN_RETRY_MS - 1_000);
  assert.equal(phone.asks, 1);
  await pass(2_000);
  assert.equal(phone.asks, 2);
  await pass(JOIN_RETRY_MS * 3);
  assert.equal(phone.asks, 5);
  phone.askFails = false;
  await pass(JOIN_RETRY_MS);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.notices.some((text) => text.includes('could not be reached')), false);
}

test('a lost connection is retried once per thirty seconds, unless its video was resumed', async (t) => {
  const room = await activeRoom(t);
  const { phone, pass } = room;
  await retryLostConnection(room);
  phone.loseConnection();
  await pass(1_000);
  phone.resume();
  const { asks } = phone;
  await pass(JOIN_RETRY_MS * 2);
  assert.equal(phone.asks, asks);
});

async function watchSyncedSeries({ pc, phone, startRoom }: DeviceRoom) {
  const mark = (code: string) => [{
    slug: media().slug, anilistId: media().anilistId, members: [friendId(code)], episode: '01', position: 0, completed: false
  }];
  pc.together.series.marks = mark(jo.code);
  phone.together.series.marks = mark(self.code);
  await startRoom();
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.room.selfId, 0);
  assert.deepEqual(pc.together.series.missing(media()), []);
  assert.deepEqual(phone.together.series.missing(media()), []);
}

test('an own device that is also a friend counts as present for a synced series', async (t) => {
  const room = await setup(t, { befriended: true });
  const { pc, phone, pass, near } = room;
  await watchSyncedSeries(room);
  assert.equal(phone.together.queue.add(media('02')), true);
  await pass(1_000);
  assert.equal(pc.room.queue?.length, 1);
  await pass(1_400_000);
  assert.equal(pc.playing?.episode, '02');
  near(phone);
  await phone.together.leave();
  await pass(1_000);
  assert.deepEqual(pc.together.series.missing(media()).map(({ name }) => name), [jo.name]);
});

test('joining a computer that plays nothing yet waits for its next video', async (t) => {
  const { pc, phone, friend, pass, target } = await setup(t);
  await pc.together.leave();
  await pc.together.host(false);
  await friend.together.join(pc.room.invite);
  phone.join.joinNow(target);
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
  assert.deepEqual(phone.loads, []);
  await pc.play(link);
  await pass(4_000);
  assert.equal(phone.playing?.slug, link.slug);
  assert.equal(phone.local.paused, false);
});
