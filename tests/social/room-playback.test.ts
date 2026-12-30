import assert from 'node:assert/strict';
import test from 'node:test';
import { previewInvite } from '$lib/backend/preview/social';
import { media, settle } from '../room/room-fakes.ts';
import { setup, alice, mika, type Session } from './social-fakes.ts';

function shareCurrentEpisode({ room, social, together, join, player }: Session) {
  assert.equal(social.shareActivity, false);
  join(alice);
  assert.equal(room.idleHost, false);
  assert.equal(room.wantsPlay, true);
  assert.equal(room.roomState?.position, 58);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  assert.equal(together.series.badge(media()), '');
  assert.equal(together.canShareEpisode, false);
  assert.equal(player.calls.some((action) => action.startsWith('load:')), false);
}

test('friends sync to the current position even with activity hidden, leaving keeps solo playback', async (t) => {
  const session = await setup(t, { active: true });
  const { room, together, join, emit, player } = session;
  shareCurrentEpisode(session);
  emit({ type: 'peerLeft', id: 1, reason: 'left' });
  assert.equal(room.idleHost, true);
  assert.equal(player.calls.includes('stop'), false);
  join(mika);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  assert.deepEqual(together.series.marks, []);
});

function sharePausedEpisode({ room, join, player }: Session) {
  join(alice);
  assert.equal(room.wantsPlay, false);
  assert.equal(room.roomState?.position, 58);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  assert.equal(player.calls.includes('play'), false);
}

test('a paused episode syncs without playing, and a brief disconnect preserves the room', async (t) => {
  const session = await setup(t, { active: false });
  const { room, join, emit, time } = session;
  sharePausedEpisode(session);
  const seq = room.roomState?.mediaSeq;
  emit({ type: 'peerLeft', id: 1, reason: 'lost' });
  await time.advance(500);
  join(alice);
  await time.advance(30_000);
  assert.equal(room.roomState?.mediaSeq, seq);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  emit({ type: 'peerLeft', id: 1, reason: 'lost' });
  await time.advance(30_000);
  assert.equal(room.idleHost, true);
});

test('an episode still opening when a friend joins syncs when ready and stays stopped after Stop for everyone', async (t) => {
  const { room, together, join, setActive } = await setup(t);
  join(alice);
  assert.equal(room.roomState?.media, null);
  setActive(true);
  together.syncCurrentEpisode();
  assert.equal(room.roomState?.position, 58);
  room.stop();
  together.syncRoom();
  assert.equal(room.roomState?.media, null);
});

test('a guest with a shared room code alone does not trigger automatic episode sharing', async (t) => {
  const { room, together, join } = await setup(t, { friends: [alice], active: true });
  join(mika);
  assert.equal(room.roomState?.media, null);
  assert.equal(together.canShareEpisode, true);
  join(alice, 2);
  assert.equal(room.roomState?.position, 58);
});

test('a direct invitation starts syncing when the invited friend joins', async (t) => {
  const { room, together, reply, join } = await setup(t, { active: true });
  const sending = together.sendInvites([alice]);
  await settle();
  reply(alice);
  await sending;
  assert.equal(Boolean(room.roomState?.media), false);
  join(alice);
  assert.equal(room.roomState?.media?.title, 'Sintel');
});

test('opening the player gives everyone a room, until they end it', async (t) => {
  const { room, together } = await setup(t, { friends: [] });
  await together.openForPlayer();
  assert.equal(room.idleHost, true);
  assert.notEqual(room.invite, '');
  await together.endRoom();
  await together.openForPlayer();
  assert.equal(room.role, 'solo');
  await together.openRoom();
  assert.equal(room.idleHost, true);
});

test('opening the player respects the offline preference', async (t) => {
  const off = await setup(t, { friends: [], startOnline: false });
  await off.together.openForPlayer();
  assert.equal(off.room.role, 'solo');
});

test('opening the player does not retry a failed room', async (t) => {
  const failing = await setup(t, { friends: [], failHost: true });
  await failing.together.openForPlayer();
  failing.room.dismissNotice();
  await failing.together.openForPlayer();
  assert.equal(failing.calls.filter((name) => name === 'room_host').length, 1);
});

test('leaving a room as a guest without friends opens the own room again', async (t) => {
  const { room, together } = await setup(t, { friends: [] });
  await together.openForPlayer();
  await together.join(previewInvite(alice));
  assert.equal(room.role, 'guest');
  await together.leave();
  assert.equal(room.idleHost, true);
});

test('handing out the code lets whoever joins with it watch along', async (t) => {
  const { room, together, join } = await setup(t, { friends: [], active: true });
  await together.openForPlayer();
  together.shareCode();
  join(mika);
  assert.equal(room.roomState?.media?.title, 'Sintel');
});

async function queueWhilePlaying({ room, together }: Session) {
  assert.equal(together.queue.placement(media('1')), 'current');
  assert.equal(together.queue.placement(media('02')), 'queue');
  assert.equal(together.queue.add(media('02')), true);
  together.queue.add(media('03'));
  assert.equal(together.queue.placement(media('02')), 'queued');
  await together.goOnline();
  assert.deepEqual(room.queue?.map((item) => item.episode), ['02', '03']);
}

test('an episode plays when nothing is on and otherwise joins the queue', async (t) => {
  const session = await setup(t, { startOnline: false, active: true });
  const { room, together, played, endPlayback } = session;
  await queueWhilePlaying(session);
  together.queue.removeCurrent();
  assert.deepEqual(played, ['02']);
  assert.equal(room.idleHost, true);
  await together.endRoom();
  together.queue.removeCurrent();
  together.queue.removeCurrent();
  assert.deepEqual(played, ['02', '03', 'stop']);
  assert.deepEqual(room.queue, []);
  endPlayback();
  assert.equal(together.queue.placement(media('01')), 'play');
});

test('removing the current episode in a room moves everyone to the next one or stops', async (t) => {
  const { room, together, join, played } = await setup(t, { active: true });
  join(alice);
  together.queue.add(media('02'));
  together.queue.removeCurrent();
  assert.equal(room.roomState?.media?.episode, '02');
  together.queue.removeCurrent();
  assert.equal(room.roomState?.media, null);
  assert.deepEqual(played, []);
});

test('a guest cannot advance or stop local playback from the queue while waiting for the host', async (t) => {
  const { room, together, played } = await setup(t, { friends: [] });
  await together.join(previewInvite(alice));
  assert.equal(room.role, 'guest');
  assert.equal(together.queue.placement(media()), 'queue');
  together.queue.play(1);
  together.queue.removeCurrent();
  assert.deepEqual(played, []);
});
