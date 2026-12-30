import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { JOIN_RETRY_MS, MAX_JOIN_RETRY_MS } from '$lib/sync/device-join.svelte';
import type { FakeDevice } from './device-fakes.svelte.ts';
import { gate, link, other, setup, type DeviceRoom } from './device-room-fixture.ts';

async function connecting(t: TestContext) {
  const room = await setup(t);
  room.phone.trailer = true;
  await room.startRoom();
  const slow = gate();
  room.network.joining = slow.opened;
  room.phone.trailer = false;
  await room.pass(1_000);
  assert.equal(room.phone.room.role, 'connecting');
  assert.equal(room.phone.joins, 1);
  return Object.assign(room, { open: slow.open });
}

function checkSoloVideo(phone: FakeDevice) {
  assert.equal(phone.room.idleHost, true);
  assert.equal(phone.playing?.slug, other.slug);
  assert.equal(phone.local.paused, false);
  assert.equal(phone.loads.length, 1);
}

test('a video that starts while an automatic join is connecting keeps playing', async (t) => {
  const { phone, pass, open } = await connecting(t);
  await phone.play(other, 300);
  await pass(3_000);
  assert.equal(phone.room.idleHost, true);
  open();
  await pass(JOIN_RETRY_MS * 2);
  assert.equal(phone.joins, 1);
  checkSoloVideo(phone);
  phone.pause();
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
});

test('a video that starts just as an automatic join connects keeps playing', async (t) => {
  const { phone, pass, open } = await connecting(t);
  const { update } = phone.join;
  phone.join.update = () => undefined;
  await phone.play(other, 300);
  await pass(1_000);
  assert.equal(phone.room.role, 'connecting');
  open();
  await pass(3_000);
  phone.join.update = update;
  checkSoloVideo(phone);
});

test('a video that starts while a tapped join is connecting still makes way for the room', async (t) => {
  const { network, phone, pass, startRoom, target } = await setup(t, { android: false });
  await startRoom();
  const { opened, open } = gate();
  network.joining = opened;
  phone.join.joinNow(target);
  await pass(1_000);
  await phone.play(other, 300);
  await pass(3_000);
  assert.equal(phone.room.role, 'connecting');
  open();
  await pass(3_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(phone.playing?.slug, link.slug);
});

type ConnectingRoom = Awaited<ReturnType<typeof connecting>>;

async function startTappedJoin({ phone, network, pass, open, target }: ConnectingRoom) {
  await phone.together.leave();
  open();
  await pass(1_000);
  const slow = gate();
  network.joining = slow.opened;
  phone.join.joinNow(target);
  await pass(1_000);
  assert.equal(phone.room.role, 'connecting');
  return slow.open;
}

async function cancelJoin({ phone, network, pass }: DeviceRoom, finish: () => void) {
  const { asks, joins } = phone;
  await phone.together.leave();
  await pass(1_000);
  assert.equal(phone.room.idleHost, true);
  network.joining = Promise.resolve();
  finish();
  await pass(JOIN_RETRY_MS * 3);
  assert.deepEqual([phone.asks, phone.joins], [asks, joins]);
  assert.equal(phone.room.idleHost, true);
  assert.equal(phone.together.panel, null);
  assert.equal(phone.room.error, '');
}

async function restartRoom({ friend, pc, phone, pass }: DeviceRoom) {
  await friend.together.leave();
  await pass(1_000);
  await friend.together.join(pc.room.invite);
  await pass(5_000);
  assert.equal(phone.room.role, 'guest');
}

for (const manual of [false, true]) {
  test(`cancelling ${manual ? 'a tapped' : 'an automatic'} join while it connects counts as leaving`, async (t) => {
    const room = await connecting(t);
    const finish = manual ? await startTappedJoin(room) : room.open;
    await cancelJoin(room, finish);
    await restartRoom(room);
  });
}

function retryCheck({ phone, pass }: DeviceRoom) {
  return async (after: number) => {
    const { joins } = phone;
    await pass(after - 1_000);
    assert.equal(phone.joins, joins, `joined before ${after}`);
    await pass(2_000);
    assert.equal(phone.joins, joins + 1, `did not join after ${after}`);
    assert.equal(phone.room.idleHost, true);
  };
}

type RetryCheck = ReturnType<typeof retryCheck>;

async function checkBackoff(fails: RetryCheck) {
  await fails(JOIN_RETRY_MS);
  for (const factor of [2, 4, 8, 16]) await fails(JOIN_RETRY_MS * factor - 1_000);
  await fails(MAX_JOIN_RETRY_MS - 1_000);
  await fails(MAX_JOIN_RETRY_MS - 1_000);
}

async function resetBackoffAfterTap({ phone, pass, target }: DeviceRoom, fails: RetryCheck) {
  phone.join.joinNow(target);
  await pass(100);
  await fails(JOIN_RETRY_MS);
  await fails(JOIN_RETRY_MS * 2 - 1_000);
}

async function reconnectInNewRoom({ pc, phone, friend, pass }: DeviceRoom) {
  const { joins } = phone;
  await friend.together.leave();
  await pass(1_000);
  await friend.together.join(pc.room.invite);
  await pass(1_000);
  assert.equal(phone.joins, joins + 1);
  phone.joinError = '';
  await pass(JOIN_RETRY_MS);
  assert.equal(phone.room.role, 'guest');
}

test('a join that keeps failing is tried less and less often until something changes', async (t) => {
  const room = await connecting(t);
  const { phone, pass, open } = room;
  const fails = retryCheck(room);
  phone.joinError = 'The room is full.';
  open();
  await pass(100);
  assert.equal(phone.room.idleHost, true);
  await checkBackoff(fails);
  await resetBackoffAfterTap(room, fails);
  await reconnectInNewRoom(room);
  await checkRetryAfterDisconnect(room, fails);
});

async function checkRetryAfterDisconnect({ phone, pass }: DeviceRoom, fails: RetryCheck) {
  phone.joinError = 'The room is full.';
  phone.loseConnection();
  await pass(100);
  await fails(JOIN_RETRY_MS);
  await fails(JOIN_RETRY_MS - 1_000);
}

test('leaving while the player still has to open does not stop later joins', async (t) => {
  const room = await connecting(t);
  const { phone, pass, open } = room;
  const player = gate();
  phone.showing = player.opened;
  open();
  await pass(1_000);
  assert.equal(phone.room.role, 'guest');
  await phone.together.leave();
  player.open();
  await pass(1_000);
  assert.equal(phone.room.idleHost, true);
  await restartRoom(room);
});
