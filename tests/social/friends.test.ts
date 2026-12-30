import assert from 'node:assert/strict';
import test from 'node:test';
import { previewInvite } from '$lib/backend/preview/social';
import { loadSettings } from '$lib/settings/preferences';
import { friendId } from '$lib/social/codes';
import { media, settle } from '../room/room-fakes.ts';
import {
  setup,
  status,
  self,
  alice,
  mika,
  jo,
  selfId,
  aliceId,
  mikaId,
  episodeInvitation,
  type Session
} from './social-fakes.ts';

async function publishActivity({ social }: Session) {
  social.publish(social.name, episodeInvitation.watching);
  await settle();
}

async function renameOffline(session: Session) {
  const { social, calls, updates } = session;
  assert.deepEqual(calls, ['social_profile']);
  assert.equal(social.name, 'Viewer-' + selfId.slice(0, 6));
  assert.equal(loadSettings().roomDisplayName, social.name);
  social.rename('   Alex   Blue    ');
  assert.equal(loadSettings().roomDisplayName, 'Alex Blue');
  await publishActivity(session);
  assert.deepEqual(updates, [{ name: 'Alex Blue', watching: null }]);
}

async function checkSharing(session: Session) {
  const { social, updates } = session;
  await publishActivity(session);
  assert.equal(updates.length, 1);
  social.setSharing(true);
  await publishActivity(session);
  assert.deepEqual(updates.at(-1)?.watching, episodeInvitation.watching);
  assert.equal(loadSettings().shareActivity, true);
  social.resetConnection();
  await publishActivity(session);
  assert.equal(updates.at(-1)?.watching, null);
  social.setSharing(false);
  assert.equal(loadSettings().shareActivity, undefined);
}

test('a profile without friends starts offline and can go online to exchange friend codes', async (t) => {
  const session = await setup(t, { friends: [] });
  const { together, calls } = session;
  await renameOffline(session);
  assert.equal(await together.goOnline(), true);
  assert.equal(calls.at(-1), 'social_online');
  await checkSharing(session);
});

function checkIdleRoom({ social, room, together }: Session) {
  assert.equal(social.startOnline, true);
  assert.equal(room.idleHost, true);
  assert.equal(social.code, self.code);
  assert.equal(together.panel, null);
  assert.equal(room.roomState?.media, null);
}

test('a saved friend opens one room at startup without sharing or changing solo playback', async (t) => {
  const session = await setup(t, { friends: [alice], active: true });
  const { social, room, together, calls, player, time } = session;
  checkIdleRoom(session);
  assert.equal(await together.goOnline(), false);
  await time.advance(12_000);
  assert.deepEqual(calls, ['social_profile', 'room_host', 'room_send']);
  assert.deepEqual(player.calls, []);
  await together.leave();
  await time.advance(12_000);
  assert.equal(room.role, 'solo');
  assert.equal(social.code, '');
  assert.equal(calls.at(-1), 'room_leave');
});

test('startup can be disabled persistently and manual online still opens a friends room', async (t) => {
  const { social, room, together, calls } = await setup(t, { startOnline: false });
  assert.deepEqual(calls, ['social_profile']);
  assert.equal(social.startOnline, false);
  assert.equal(loadSettings().startOnline, false);
  assert.equal(await together.goOnline(), true);
  assert.equal(room.idleHost, true);
  social.setStartOnline(true);
  assert.equal(loadSettings().startOnline, undefined);
  social.setStartOnline(false);
  assert.equal(loadSettings().startOnline, false);
  assert.equal(room.idleHost, true);
});

test('a failed automatic connection stays quiet and can be retried without a loop', async (t) => {
  const { room, social, together, calls, allowHost } = await setup(t, { failHost: true });
  assert.equal(room.role, 'solo');
  assert.equal(together.panel, null);
  assert.equal(social.code, '');
  assert.match(social.notice?.text ?? '', /relay/);
  assert.deepEqual(calls, ['social_profile', 'room_host', 'room_leave']);
  allowHost();
  assert.equal(await together.goOnline(), true);
  assert.equal(room.error, '');
  assert.equal(room.idleHost, true);
});

async function addFirstFriend({ room, together, calls, reply }: Session) {
  const sending = together.add(alice.code);
  await settle();
  assert.equal(room.role, 'solo');
  reply(alice);
  assert.equal(await sending, true);
  assert.equal(room.idleHost, true);
  assert.equal(calls.filter((name) => name === 'room_host').length, 1);
}

test('making the first friend opens a room and removing the last friend closes it', async (t) => {
  const session = await setup(t, { friends: [] });
  const { room, social, together, reply } = session;
  await addFirstFriend(session);
  const next = together.add(mika.code);
  reply(mika);
  await next;
  await together.remove(alice);
  assert.equal(room.role, 'host');
  await together.remove(mika);
  assert.equal(social.friends.length, 0);
  assert.equal(social.code, '');
  assert.equal(room.role, 'solo');
});

test('accepting the first friend request starts hosting on the receiving side', async (t) => {
  const { room, together, channel, friendAnswer } = await setup(t, { friends: [] });
  await together.goOnline();
  friendAnswer();
  const add = { type: 'friendRequest', id: aliceId, from: alice } as const;
  channel.onmessage(add);
  await together.answer(add, true);
  assert.equal(room.idleHost, true);
});

async function checkRequestExpiry({ social, channel }: Session) {
  assert.equal(await social.send(self.code, { type: 'add' }), false);
  assert.equal(await social.send(previewInvite(jo), { type: 'add' }), false);
  await social.goOnline();
  channel.onmessage({ ...episodeInvitation, from: jo });
  assert.equal(social.requests.length, 0);
  channel.onmessage(episodeInvitation);
  channel.onmessage(episodeInvitation);
  assert.equal(social.requests.length, 1);
  channel.onmessage({ type: 'expired', id: selfId });
  assert.equal(social.requests.length, 0);
}

test('friend requests are explicit and delayed responses cannot restore a previous session', async (t) => {
  const session = await setup(t);
  const { social, reply } = session;
  await checkRequestExpiry(session);
  const adding = social.send(jo.code, { type: 'add' });
  assert.equal(await social.send(jo.code, { type: 'add' }), false);
  social.resetConnection();
  reply(jo);
  assert.equal(await adding, false);
  assert.equal(social.friend(friendId(jo.code)), undefined);
  assert.deepEqual(social.pending, {});
});

test('stale status responses cannot restore removed friends or their badges', async (t) => {
  const { social, together, reply, sync } = await setup(t);
  await sync(alice);
  await sync(mika);
  const refreshing = social.refresh(() => true);
  await together.remove(alice);
  reply(alice);
  reply(mika, status({ ...mika, name: 'New name' }));
  await refreshing;
  assert.equal(social.friend(aliceId), undefined);
  assert.equal(social.presence[aliceId], undefined);
  assert.equal(together.series.badge(media()), 'New name');
  assert.deepEqual(together.series.markFor(media())?.members, [mikaId]);
});

async function answerSyncedFriend({ together, social, reply }: Session, accepted: boolean) {
  const asking = together.askWaiting(() => true);
  await settle();
  assert.equal(social.notice, null);
  reply(alice, accepted ? status(alice) : null);
  await asking;
}

test('a synced friend waits for acceptance, is asked quietly and then opens a room', async (t) => {
  const session = await setup(t, { friends: [] });
  const { social, room, together } = session;
  assert.equal(social.shared, undefined);
  together.applyFriends([alice, self]);
  await settle();
  assert.equal(social.code, self.code);
  assert.deepEqual(social.waiting, [alice]);
  assert.deepEqual(social.shared, [alice, self]);
  await answerSyncedFriend(session, true);
  assert.deepEqual(social.friends, [alice]);
  assert.deepEqual(social.waiting, []);
  assert.deepEqual(social.shared, [alice, self]);
  assert.equal(room.idleHost, true);
});

function checkDeclinedFriend({ social }: Session) {
  assert.deepEqual(social.waiting, [alice]);
  assert.deepEqual(social.unasked, []);
}

test('a declined synced friend is not asked again after a restart but can be asked by hand', async (t) => {
  const session = await setup(t, { friends: [] });
  const { social, together, reply } = session;
  together.applyFriends([alice]);
  await settle();
  await answerSyncedFriend(session, false);
  checkDeclinedFriend(session);
  await social.init();
  checkDeclinedFriend(session);
  const again = together.add(alice.code);
  await settle();
  reply(alice);
  assert.equal(await again, true);
  assert.deepEqual(social.friends, [alice]);
});

test('the first sync keeps local friends and a later synced removal takes them off this device', async (t) => {
  const { social, together, calls } = await setup(t, { friends: [alice, mika] });
  together.applyFriends([alice, jo]);
  assert.deepEqual(social.friends, [alice, mika]);
  assert.deepEqual(social.shared, [alice, mika, jo]);
  together.applyFriends([alice]);
  assert.deepEqual(social.shared, [alice]);
  await settle();
  assert.deepEqual(social.friends, [alice]);
  assert.deepEqual(social.waiting, []);
  assert.equal(calls.filter((name) => name === 'social_remove').length, 1);
});
