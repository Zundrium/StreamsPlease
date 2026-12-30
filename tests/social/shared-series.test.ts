import assert from 'node:assert/strict';
import test from 'node:test';
import type { SocialRequest } from '$lib/social/types';
import { media, settle } from '../room/room-fakes.ts';
import { invitation, setup, alice, mika, jo, selfId, aliceId, type Session } from './social-fakes.ts';

test('syncing needs the friend to accept and is separate from playback', async (t) => {
  const { social, together, player, room, reply, sync, followed } = await setup(t);
  const declined = together.series.sync(media(), alice);
  await settle();
  reply(alice, null);
  await declined;
  assert.equal(together.series.badge(media()), '');
  await sync(alice);
  assert.equal(together.series.badge(media()), 'Alice');
  assert.deepEqual(followed, ['Sintel']);
  assert.match(social.notice?.text ?? '', /now synced with Alice/);
  assert.equal(room.idleHost, true);
  assert.deepEqual(player.calls, []);
});

test('accepting a sync request links the series and declining does not', async (t) => {
  const { social, together, channel, friendAnswer, joins } = await setup(t);
  friendAnswer();
  const { slug, title, imageUrl, anilistId } = media();
  const prompt: SocialRequest = { type: 'sync', id: selfId, from: alice, series: { slug, title, imageUrl, anilistId } };
  channel.onmessage({ ...prompt, from: jo });
  assert.equal(social.requests.length, 0);
  channel.onmessage(prompt);
  await together.answer(prompt, false);
  assert.equal(together.series.badge(media()), '');
  channel.onmessage(prompt);
  await together.answer(prompt, true);
  assert.equal(together.series.badge(media()), 'Alice');
  assert.deepEqual(joins, []);
});

async function inviteMissingFriend({ together, sync, reply, player }: Session) {
  await sync(alice);
  assert.deepEqual(together.series.missing(media()), [alice]);
  const playing = together.playSynced(media());
  await settle();
  assert.equal(together.waiting, 'Sintel');
  reply(alice);
  await playing;
  assert.deepEqual(player.calls, []);
}

test('playing a synced series invites the missing friend and starts once they join', async (t) => {
  const session = await setup(t);
  const { together, player, join, values } = session;
  await inviteMissingFriend(session);
  join(alice);
  await settle();
  assert.equal(player.calls[0], 'load:01@12');
  together.series.record(media(), 62, 200);
  assert.equal(together.series.resume(media()), 62);
  assert.match(values.get('streamsplease.watching.v1.' + selfId) ?? '', /"position":62/);
});

async function declineGroupPlayback({ together, sync, reply, join, player }: Session) {
  await sync(alice);
  await sync(mika);
  const playing = together.playSynced(media());
  await settle();
  reply(alice);
  await settle();
  join(alice);
  assert.deepEqual(player.calls, []);
  reply(mika, null);
  await playing;
}

test('a synced series waits for everyone and stays stopped when one friend declines', async (t) => {
  const session = await setup(t);
  const { social, together, player, join } = session;
  await declineGroupPlayback(session);
  assert.equal(together.waiting, '');
  assert.match(social.notice?.text ?? '', /synced with Mika, who did not join/);
  join(mika, 2);
  assert.deepEqual(player.calls, []);
  together.startTogether(invitation);
  await settle();
  assert.equal(player.calls[0], 'load:01@12');
});

test('unsyncing allows playback without that friend', async (t) => {
  const { social, together, sync } = await setup(t);
  await sync(alice);
  together.series.unsync(media(), aliceId);
  assert.equal(together.series.badge(media()), '');
  assert.deepEqual(together.series.missing(media()), []);
  assert.match(social.notice?.text ?? '', /no longer synced with Alice/);
});

test('a synced episode leaves the queue when its friend leaves the room', async (t) => {
  const { room, together, join, emit, sync } = await setup(t);
  await sync(alice);
  join(alice);
  join(mika, 2);
  together.queue.add(media());
  assert.equal(room.queue?.length, 1);
  emit({ type: 'peerLeft', id: 1, reason: 'left' });
  assert.equal(room.queue?.length, 0);
  together.queue.add(media());
  assert.equal(room.queue?.length, 0);
});

test('a synced episode is not shared with a different friend who joins', async (t) => {
  const { room, join, sync } = await setup(t, { active: true });
  await sync(alice);
  join(mika);
  assert.equal(Boolean(room.roomState?.media), false);
  join(alice, 2);
  assert.equal(room.roomState?.media?.title, 'Sintel');
});
