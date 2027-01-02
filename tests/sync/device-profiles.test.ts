import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { link, other, setup, type DeviceRoom } from './device-room-fixture.ts';
import type { FakeDevice } from './device-fakes.svelte.ts';

const sem = { id: 'main', name: 'Sem' };
const anna = { id: 'a'.repeat(32), name: 'Anna' };

async function twoPeople(t: TestContext, options = {}) {
  const room = await setup(t, options);
  room.phone.switchProfile(anna);
  await room.pass(1_000);
  return room;
}

const roster = ({ room }: FakeDevice) => room.roster.map(({ id, name }) => [id, name]);

async function joinSem({ pc, phone, target, pass }: DeviceRoom) {
  assert.equal(phone.handoff.offer?.profile?.name, 'Sem');
  phone.join.joinNow(target);
  await pass(8_000);
  assert.equal(phone.room.role, 'guest');
  assert.equal(pc.room.ownDevice, null);
}

test('her computer joins the room on his computer as a second person', async (t) => {
  const room = await twoPeople(t, { android: false });
  const { pc, phone, near, pass } = room;
  await pc.play(link, 100);
  await pass(3_000);
  await joinSem(room);
  assert.deepEqual(roster(pc), [[0, 'Sem'], [1, 'Anna']]);
  assert.equal(phone.room.selfId, 1);
  assert.equal(phone.playing?.slug, link.slug);
  near(phone);
  assert.equal(phone.together.queue.add(other), true);
  await pass(1_000);
  assert.deepEqual(pc.room.queue?.map(({ addedBy }) => addedBy), [1]);
});

test('another profile never follows by itself and is never paused', async (t) => {
  const { pc, phone, pass, startRoom } = await twoPeople(t);
  await pc.play(link, 100);
  await pass(3_000);
  assert.equal(phone.handoff.take(pc.id), null);
  await startRoom();
  await pass(60_000);
  assert.equal(phone.asks, 0);
  assert.equal(pc.local.paused, false);
  assert.equal(phone.handoff.offer?.profile?.name, 'Sem');
});

test('a phone that returns to the profile of the computer follows its room again', async (t) => {
  const { pc, phone, pass, startRoom } = await setup(t);
  await startRoom();
  assert.equal(phone.room.selfId, 0);
  phone.switchProfile(anna);
  await pass(5_000);
  assert.notEqual(phone.room.role, 'guest');
  phone.switchProfile(sem);
  await pass(5_000);
  assert.equal(phone.room.selfId, 0);
  assert.equal(pc.room.ownDevice?.blocking, false);
});

test('a second device that switches rejoins as another person', async (t) => {
  const { pc, phone, pass, startRoom, target } = await setup(t);
  await startRoom();
  phone.switchProfile(anna);
  await pass(2_000);
  phone.join.joinNow(target);
  await pass(5_000);
  assert.deepEqual(roster(pc).map(([, name]) => name), ['Sem', 'Alice', 'Anna']);
  assert.equal(pc.room.ownDevice, null);
});

test('two devices on her profile share one seat, also through his computer', async (t) => {
  const { pc, phone, friend, pass, target } = await twoPeople(t, { android: false });
  friend.link(pc, phone);
  pc.link(phone, friend);
  friend.switchProfile(anna);
  await pc.play(link, 100);
  await pass(3_000);
  phone.join.joinNow(target);
  friend.join.joinNow(target);
  await pass(8_000);
  assert.deepEqual(roster(pc), [[0, 'Sem'], [1, 'Anna']]);
  assert.deepEqual([phone.room.selfId, friend.room.selfId], [1, 1]);
});

test('his computer invites her while it is a guest itself', async (t) => {
  const { pc, phone, friend, pass, target } = await twoPeople(t, { android: false });
  await friend.together.host(false);
  await pc.together.join(friend.room.invite);
  await friend.play(link, 100);
  await pass(5_000);
  phone.join.joinNow(target);
  await pass(5_000);
  assert.deepEqual(roster(friend).map(([, name]) => name), ['Alice', 'Sem', 'Anna']);
  assert.notEqual(phone.room.selfId, pc.room.selfId);
});

test('an older device without a profile is the main person', async (t) => {
  const { pc, phone, pass, startRoom, target } = await setup(t);
  phone.old = true;
  await startRoom();
  assert.equal(phone.room.selfId, 0);
  await phone.together.leave();
  pc.switchProfile(anna);
  await pass(1_000);
  await pc.play(link, 100);
  await pass(3_000);
  phone.join.joinNow(target);
  await pass(5_000);
  assert.deepEqual(roster(pc), [[0, 'Anna'], [phone.room.selfId, 'Phone']]);
  assert.notEqual(phone.room.selfId, 0);
});
