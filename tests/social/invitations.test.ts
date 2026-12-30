import assert from 'node:assert/strict';
import test from 'node:test';
import { previewInvite } from '$lib/backend/preview/social';
import { media, roomState, settle } from '../room/room-fakes.ts';
import {
  invitation,
  setup,
  self,
  alice,
  mika,
  showAliceRoster,
  episodeInvitation,
  type Session
} from './social-fakes.ts';

async function acceptWhileMikaIsWatching({ together, room, player, join, reply }: Session) {
  const sending = together.sendInvites([alice], invitation);
  await settle();
  assert.equal(room.role, 'host');
  assert.equal(together.waiting, 'Sintel');
  join(mika, 2);
  reply(alice);
  await sending;
  assert.deepEqual(player.calls, []);
}

test('poster playback waits for acceptance and the right guest, even if another friend joined first', async (t) => {
  const session = await setup(t, { active: true });
  const { together, player, join, emit, followed } = session;
  await acceptWhileMikaIsWatching(session);
  emit({ type: 'peerLeft', id: 2, reason: 'left' });
  join(alice);
  await settle();
  assert.equal(player.calls[0], 'load:01@12');
  assert.equal(together.waiting, '');
  assert.deepEqual(followed, ['Sintel']);
  assert.deepEqual(together.series.marks, []);
});

test('an early roster message cannot start playback before the answer arrives', async (t) => {
  const { together, player, join, reply } = await setup(t);
  const sending = together.sendInvites([alice], invitation);
  await settle();
  join(alice);
  assert.deepEqual(player.calls, []);
  reply(alice);
  await sending;
  await settle();
  assert.equal(player.calls[0], 'load:01@12');
});

test('declining a poster invitation leaves the automatic room open without a badge or playback', async (t) => {
  const { together, room, player, reply } = await setup(t);
  const sending = together.sendInvites([alice], invitation);
  await settle();
  reply(alice, null);
  await sending;
  assert.equal(room.idleHost, true);
  assert.equal(together.waiting, '');
  assert.deepEqual(together.series.marks, []);
  assert.deepEqual(player.calls, []);
});

async function replaceDuringInvitation({ together, player, reply, join, replacePlayback }: Session) {
  const sending = together.sendInvites([alice], invitation);
  await settle();
  replacePlayback();
  join(alice);
  reply(alice);
  await sending;
  assert.equal(together.waiting, '');
  assert.deepEqual(player.calls, []);
}

test('leaving or replacing playback invalidates a pending poster invitation', async (t) => {
  const session = await setup(t);
  const { together, player, reply } = session;
  await replaceDuringInvitation(session);
  const next = together.sendInvites([mika], invitation);
  await settle();
  await together.leave();
  reply(mika);
  await next;
  assert.deepEqual(player.calls, []);
  assert.deepEqual(together.series.marks, []);
});

async function acceptEpisode({ together, social, room, channel, emit }: Session) {
  await social.goOnline();
  channel.onmessage(episodeInvitation);
  await together.answer(episodeInvitation, true);
  assert.equal(room.role, 'guest');
  assert.deepEqual(together.series.marks, []);
  emit({ type: 'state', state: roomState() });
  assert.deepEqual(together.series.marks, []);
}

test('an incoming episode invite joins the room without syncing the series', async (t) => {
  const session = await setup(t);
  const { social, together } = session;
  await acceptEpisode(session);
  showAliceRoster(session);
  assert.deepEqual(together.series.marks, []);
  assert.equal(social.code, self.code);
  await together.sendInvites([mika]);
  assert.match(social.notice?.text ?? '', /Only the host/);
});

async function tryInvalidInvites({ social, together, wrongRoom, channel, calls }: Session) {
  await social.goOnline();
  wrongRoom();
  channel.onmessage(episodeInvitation);
  await together.answer(episodeInvitation, true);
  assert.equal(calls.includes('room_join'), false);
  assert.equal(social.code, self.code);
  await together.join(self.code);
  assert.equal(calls.includes('room_join'), false);
  assert.equal(social.code, self.code);
}

test('a bad room response cannot switch sessions and a failed join restores availability', async (t) => {
  const session = await setup(t);
  const { together, social, room, calls, rejectJoin } = session;
  await tryInvalidInvites(session);
  rejectJoin();
  await together.join(previewInvite(alice));
  assert.equal(room.idleHost, true);
  assert.equal(room.error, 'Locked');
  assert.equal(social.code, self.code);
  assert.deepEqual(calls.slice(-4), ['room_join', 'room_leave', 'room_host', 'room_send']);
});

test('a friend who is already in the room starts the episode without another invitation', async (t) => {
  const { together, player, join } = await setup(t);
  await together.goOnline();
  join(alice);
  together.startTogether(invitation);
  await settle();
  assert.equal(player.calls.filter((call) => call.startsWith('load')).length, 1);
  assert.deepEqual(together.series.marks, []);
});

test('watching together adds a new series to the library once and says so', async (t) => {
  const { together, social, join, followed } = await setup(t);
  await together.goOnline();
  join(alice);
  together.startTogether(invitation);
  await settle();
  assert.deepEqual(followed, ['Sintel']);
  assert.match(social.notice?.text ?? '', /Sintel was added to your library\./);
  social.notice = null;
  together.syncRoom();
  assert.equal(social.notice, null);
});

test('watching with a guest who is not a friend adds the series without a link', async (t) => {
  const { together, room, social, emit, followed } = await setup(t);
  await together.goOnline();
  emit({ type: 'peerJoined', id: 5, person: 5, name: 'Stranger' });
  room.load(media(), 0);
  await settle();
  together.syncRoom();
  assert.deepEqual(followed, ['Sintel']);
  assert.deepEqual(together.series.marks, []);
  assert.equal(social.notice?.text, 'Sintel was added to your library.');
});
