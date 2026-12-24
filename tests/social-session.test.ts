import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import type { BackendCall } from '../src/lib/backend/commands.ts';
import { PREVIEW_PEOPLE, previewInvite } from '../src/lib/backend/preview-social.ts';
import type { RoomChannel } from '../src/lib/room/protocol.ts';
import { RoomSession } from '../src/lib/room/session.svelte.ts';
import { BackendRoomTransport } from '../src/lib/room/transport.ts';
import { loadSettings } from '../src/lib/settings.ts';
import { friendId } from '../src/lib/social/codes.ts';
import { SocialSession } from '../src/lib/social/session.svelte.ts';
import { WatchTogether } from '../src/lib/social/together.svelte.ts';
import type { Friend, FriendStatus, SocialAction, SocialRequest, SubsPleaseShowResponse, Watching } from '../src/lib/types.ts';
import { FakePlayer, FakeTime, localPlayback, media, roomState, settle } from './room-fakes.ts';

const { self, alice, mika, jo } = PREVIEW_PEOPLE;
const id = friendId(self.code);
const other = friendId(alice.code);
const second = friendId(mika.code);
const request: SocialRequest = { type: 'invitation', id, from: alice, watching: { title: 'Sintel', episode: '01' } };
const details: SubsPleaseShowResponse = {
  title: 'Sintel', slug: 'sintel', metadata_id: 7, image_url: '', synopsis: '', episode: {}, batch: {}
};
const invitation = { episode: media(), details };

function status(person: Friend): FriendStatus {
  return { person, watching: null, rejoin: null };
}

async function setup(t: TestContext, options: {
  friends?: Friend[];
  startOnline?: boolean;
  failHost?: boolean;
  active?: boolean;
} = {}) {
  const values = new Map<string, string>();
  values.set('streamsplease.settings.v1', JSON.stringify({ startOnline: options.startOnline }));
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage } });
  const time = new FakeTime();
  const player = new FakePlayer(time);
  const channel: RoomChannel = { onmessage: () => undefined };
  const rooms: RoomChannel[] = [];
  const calls: string[] = [];
  const joins: string[] = [];
  const updates: Array<{ name: string; watching: Watching | null }> = [];
  const followed: string[] = [];
  const deferred = new Map<string, (result: FriendStatus | null) => void>();
  let generation = 0;
  let answer: { friend: Friend; invite: string | null } = { friend: alice, invite: previewInvite(alice) };
  let failJoin = false;
  let failHost = options.failHost;
  let active = options.active;
  const call = (async (command: string, args: { code: string; action: SocialAction; name: string; watching: Watching | null; invite: string }) => {
    calls.push(command);
    switch (command) {
      case 'social_profile': return { id, friends: options.friends ?? [alice, mika] };
      case 'social_update': updates.push(args); return;
      case 'social_online': return self.code;
      case 'social_contact': return new Promise<FriendStatus | null>((resolve) => deferred.set(args.code, resolve));
      case 'social_answer': return answer;
      case 'room_host':
        if (failHost) throw new Error('No relay answered.');
        return { invite: previewInvite(self) };
      case 'room_join':
        joins.push(args.invite);
        if (failJoin) throw new Error('Locked');
        return { selfId: 1, hostName: alice.name };
    }
  }) as BackendCall;
  const social = new SocialSession({ call, channel: () => channel });
  const room = new RoomSession({
    port: player, now: time.read, setTimer: time.setTimer,
    createTransport: (onEvent, onError) => new BackendRoomTransport({
      call, onEvent, onError, createChannel: () => {
        const channel: RoomChannel = { onmessage: () => undefined };
        rooms.push(channel);
        return channel;
      }
    })
  });
  const together = new WatchTogether({
    room, social, quality: () => '1080', loadShow: async () => details,
    follow: (series) => {
      if (followed.includes(series.title)) return false;
      followed.push(series.title);
      return true;
    },
    playbackGeneration: () => generation,
    savedPosition: () => 12,
    unwatchedEpisode: () => undefined,
    showPlayer: async () => undefined,
    currentEpisode: () => active === undefined ? null : media(),
    adopt: () => {
      if (active !== undefined) room.adopt(media(), localPlayback({ paused: !active, position: 58, sampledAt: time.now }), 1);
    }
  });
  t.after(() => {
    together.dispose();
    room.dispose();
    Reflect.deleteProperty(globalThis, 'window');
  });
  await together.init();
  function reply(friend: Friend, value: FriendStatus | null = status(friend)) {
    const resolve = deferred.get(friend.code);
    assert.ok(resolve);
    deferred.delete(friend.code);
    resolve(value);
  }
  function emit(value: unknown) {
    rooms.at(-1)?.onmessage(value);
    together.syncRoom();
  }
  function join(friend: Friend, guestId = 1) {
    emit({ type: 'peerJoined', id: guestId, name: friend.name, friendCode: friend.code });
  }
  async function sync(friend: Friend) {
    const syncing = together.sync(media(), friend);
    await settle();
    reply(friend);
    await syncing;
  }
  return {
    sync, room, social, together, player, calls, channel, updates, followed, reply, emit, join, joins, values, time,
    allowHost: () => { failHost = false; },
    setActive: (watching: boolean) => { active = watching; },
    friendAnswer: () => { answer = { friend: alice, invite: null }; },
    replacePlayback: () => { generation++; },
    wrongRoom: () => { answer = { friend: alice, invite: previewInvite(mika) }; },
    rejectJoin: () => { failJoin = true; }
  };
}

test('a profile without friends starts offline and can go online to exchange friend codes', async (t) => {
  const { social, calls, updates, together } = await setup(t, { friends: [] });
  assert.deepEqual(calls, ['social_profile']);
  assert.equal(social.name, 'Viewer-' + id.slice(0, 6));
  assert.equal(loadSettings().roomDisplayName, social.name);
  social.rename('   Alex   Blue    ');
  assert.equal(loadSettings().roomDisplayName, 'Alex Blue');
  social.publish(social.name, request.watching);
  await settle();
  assert.deepEqual(updates, [{ name: 'Alex Blue', watching: null }]);
  assert.equal(await together.goOnline(), true);
  assert.equal(calls.at(-1), 'social_online');
  social.publish(social.name, request.watching);
  await settle();
  assert.equal(updates.length, 1);
  social.setSharing(true);
  social.publish(social.name, request.watching);
  await settle();
  assert.deepEqual(updates.at(-1)?.watching, request.watching);
  assert.equal(loadSettings().shareActivity, true);
  social.resetConnection();
  social.publish(social.name, request.watching);
  await settle();
  assert.equal(updates.at(-1)?.watching, null);
  social.setSharing(false);
  assert.equal(loadSettings().shareActivity, undefined);
});

test('a saved friend opens one room at startup without sharing or changing solo playback', async (t) => {
  const { social, room, together, calls, player, time } = await setup(t, { friends: [alice], active: true });
  assert.equal(social.startOnline, true);
  assert.equal(room.idleHost, true);
  assert.equal(social.code, self.code);
  assert.equal(together.panel, null);
  assert.equal(room.roomState?.media, null);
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

test('making the first friend opens a room and removing the last friend closes it', async (t) => {
  const { room, social, together, calls, reply } = await setup(t, { friends: [] });
  const sending = together.add(alice.code);
  await settle();
  assert.equal(room.role, 'solo');
  reply(alice);
  assert.equal(await sending, true);
  assert.equal(room.idleHost, true);
  assert.equal(calls.filter((name) => name === 'room_host').length, 1);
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
  const add = { type: 'friendRequest', id: other, from: alice } as const;
  channel.onmessage(add);
  await together.answer(add, true);
  assert.equal(room.idleHost, true);
});

test('adding a first friend from the guest roster opens a room after leaving', async (t) => {
  const { room, social, together, emit, reply } = await setup(t, { friends: [] });
  await together.join(previewInvite(alice));
  const base = { phase: 'idle', progress: null, blocking: false };
  emit({ type: 'roster', participants: [
    { ...base, id: 0, name: alice.name, host: true, friendCode: alice.code },
    { ...base, id: 1, name: social.name, host: false, friendCode: self.code }
  ] });
  const adding = together.add(alice.code);
  reply(alice);
  assert.equal(await adding, true);
  assert.equal(room.role, 'guest');
  await together.leave();
  assert.equal(room.idleHost, true);
});

test('automatic hosts can join each other and return to hosting after leaving or losing the room', async (t) => {
  const { room, social, together, emit } = await setup(t);
  await together.join(previewInvite(alice));
  assert.equal(room.role, 'guest');
  assert.equal(room.automatic, false);
  await together.leave();
  assert.equal(room.idleHost, true);
  await together.join(previewInvite(alice));
  emit({ type: 'closed', reason: 'ended' });
  await together.closed();
  assert.equal(room.idleHost, true);
  assert.equal(social.code, self.code);
  await together.leave();
  assert.equal(room.role, 'solo');
});

test('direct join looks up a fresh ticket before replacing an open room', async (t) => {
  const { room, social, together, joins, reply } = await setup(t);
  const old = previewInvite(alice);
  const fresh = old.split('#')[0] + '#' + 'u'.repeat(52);
  social.presence = { [other]: { watching: null, rejoin: old } };
  const denied = together.joinFriend(alice);
  reply(alice);
  await denied;
  assert.equal(joins.length, 0);
  assert.equal(room.idleHost, true);
  const allowed = together.joinFriend(alice);
  reply(alice, { ...status(alice), rejoin: fresh });
  await allowed;
  assert.deepEqual(joins, [fresh]);
  assert.equal(room.role, 'guest');
});

test('a late join lookup cannot switch rooms after cancelling, closing the panel or going offline', async (t) => {
  const { room, together, joins, reply } = await setup(t);
  together.panel = 'friends';
  let selected = true;
  const cancelled = together.joinFriend(alice, () => selected);
  selected = false;
  reply(alice, { ...status(alice), rejoin: previewInvite(alice) });
  await cancelled;
  assert.equal(room.idleHost, true);
  assert.equal(together.opening, false);
  const closed = together.joinFriend(alice);
  together.close();
  reply(alice, { ...status(alice), rejoin: previewInvite(alice) });
  await closed;
  assert.equal(room.idleHost, true);
  const offline = together.joinFriend(alice);
  await together.leave();
  reply(alice, { ...status(alice), rejoin: previewInvite(alice) });
  await offline;
  assert.equal(room.role, 'solo');
  assert.equal(joins.length, 0);
});

test('friends sync to the current position even with activity hidden, leaving keeps solo playback', async (t) => {
  const { room, social, together, join, emit, player } = await setup(t, { active: true });
  assert.equal(social.shareActivity, false);
  join(alice);
  assert.equal(room.idleHost, false);
  assert.equal(room.wantsPlay, true);
  assert.equal(room.roomState?.position, 58);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  assert.equal(together.badge(media()), '');
  assert.equal(together.canShareEpisode, false);
  assert.equal(player.calls.some((action) => action.startsWith('load:')), false);
  emit({ type: 'peerLeft', id: 1, reason: 'left' });
  assert.equal(room.idleHost, true);
  assert.equal(player.calls.includes('stop'), false);
  join(mika);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  assert.deepEqual(together.marks, []);
});

test('a paused episode syncs without playing, and a brief disconnect preserves the room', async (t) => {
  const { room, join, emit, time, player } = await setup(t, { active: false });
  join(alice);
  assert.equal(room.wantsPlay, false);
  assert.equal(room.roomState?.position, 58);
  assert.equal(room.roomState?.media?.title, 'Sintel');
  assert.equal(player.calls.includes('play'), false);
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

test('friend requests are explicit and delayed responses cannot restore a previous session', async (t) => {
  const { social, channel, reply } = await setup(t);
  assert.equal(await social.send(self.code, { type: 'add' }), false);
  assert.equal(await social.send(previewInvite(jo), { type: 'add' }), false);
  await social.goOnline();
  channel.onmessage({ ...request, from: jo });
  assert.equal(social.requests.length, 0);
  channel.onmessage(request);
  channel.onmessage(request);
  assert.equal(social.requests.length, 1);
  channel.onmessage({ type: 'expired', id });
  assert.equal(social.requests.length, 0);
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
  assert.equal(social.friend(other), undefined);
  assert.equal(social.presence[other], undefined);
  assert.equal(together.badge(media()), 'New name');
  assert.deepEqual(together.synced(media())?.members, [second]);
});

test('poster playback waits for acceptance and the right guest, even if another friend joined first', async (t) => {
  const { together, room, player, join, emit, reply, followed } = await setup(t, { active: true });
  const sending = together.sendInvites([alice], invitation);
  await settle();
  assert.equal(room.role, 'host');
  assert.equal(together.waiting, 'Sintel');
  join(mika, 2);
  reply(alice);
  await sending;
  assert.deepEqual(player.calls, []);
  emit({ type: 'peerLeft', id: 2, reason: 'left' });
  join(alice);
  await settle();
  assert.equal(player.calls[0], 'load:01@12');
  assert.equal(together.waiting, '');
  assert.deepEqual(followed, ['Sintel']);
  assert.deepEqual(together.marks, []);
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

test('syncing needs the friend to accept and is separate from playback', async (t) => {
  const { social, together, player, room, reply, sync, followed } = await setup(t);
  const declined = together.sync(media(), alice);
  await settle();
  reply(alice, null);
  await declined;
  assert.equal(together.badge(media()), '');
  await sync(alice);
  assert.equal(together.badge(media()), 'Alice');
  assert.deepEqual(followed, ['Sintel']);
  assert.match(social.notice?.text ?? '', /now synced with Alice/);
  assert.equal(room.idleHost, true);
  assert.deepEqual(player.calls, []);
});

test('accepting a sync request links the series and declining does not', async (t) => {
  const { social, together, channel, friendAnswer, joins } = await setup(t);
  friendAnswer();
  const { slug, title, imageUrl, anilistId } = media();
  const prompt: SocialRequest = { type: 'sync', id, from: alice, series: { slug, title, imageUrl, anilistId } };
  channel.onmessage({ ...prompt, from: jo });
  assert.equal(social.requests.length, 0);
  channel.onmessage(prompt);
  await together.answer(prompt, false);
  assert.equal(together.badge(media()), '');
  channel.onmessage(prompt);
  await together.answer(prompt, true);
  assert.equal(together.badge(media()), 'Alice');
  assert.deepEqual(joins, []);
});

test('playing a synced series invites the missing friend and starts once they join', async (t) => {
  const { together, player, reply, join, sync, values } = await setup(t);
  await sync(alice);
  assert.deepEqual(together.missing(media()), [alice]);
  const playing = together.playSynced(media());
  await settle();
  assert.equal(together.waiting, 'Sintel');
  reply(alice);
  await playing;
  assert.deepEqual(player.calls, []);
  join(alice);
  await settle();
  assert.equal(player.calls[0], 'load:01@12');
  together.record(media(), 62, 200);
  assert.equal(together.resume(media()), 62);
  assert.match(values.get('streamsplease.watching.v1.' + id) ?? '', /"position":62/);
});

test('a synced series waits for everyone and stays stopped when one friend declines', async (t) => {
  const { social, together, player, reply, join, sync } = await setup(t);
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
  together.unsync(media(), other);
  assert.equal(together.badge(media()), '');
  assert.deepEqual(together.missing(media()), []);
  assert.match(social.notice?.text ?? '', /no longer synced with Alice/);
});

test('a synced episode leaves the queue when its friend leaves the room', async (t) => {
  const { room, together, join, emit, sync } = await setup(t);
  await sync(alice);
  join(alice);
  join(mika, 2);
  together.enqueue(media());
  assert.equal(room.queue?.length, 1);
  emit({ type: 'peerLeft', id: 1, reason: 'left' });
  assert.equal(room.queue?.length, 0);
  together.enqueue(media());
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

test('declining a poster invitation leaves the automatic room open without a badge or playback', async (t) => {
  const { together, room, player, reply } = await setup(t);
  const sending = together.sendInvites([alice], invitation);
  await settle();
  reply(alice, null);
  await sending;
  assert.equal(room.idleHost, true);
  assert.equal(together.waiting, '');
  assert.deepEqual(together.marks, []);
  assert.deepEqual(player.calls, []);
});

test('leaving or replacing playback invalidates a pending poster invitation', async (t) => {
  const { together, player, reply, join, replacePlayback } = await setup(t);
  const sending = together.sendInvites([alice], invitation);
  await settle();
  replacePlayback();
  join(alice);
  reply(alice);
  await sending;
  assert.equal(together.waiting, '');
  assert.deepEqual(player.calls, []);
  const next = together.sendInvites([mika], invitation);
  await settle();
  await together.leave();
  reply(mika);
  await next;
  assert.deepEqual(player.calls, []);
  assert.deepEqual(together.marks, []);
});

test('an incoming episode invite joins the room without syncing the series', async (t) => {
  const { together, social, room, channel, emit } = await setup(t);
  await social.goOnline();
  channel.onmessage(request);
  await together.answer(request, true);
  assert.equal(room.role, 'guest');
  assert.deepEqual(together.marks, []);
  emit({ type: 'state', state: roomState() });
  assert.deepEqual(together.marks, []);
  const base = { phase: 'idle', progress: null, blocking: false };
  emit({ type: 'roster', participants: [
    { ...base, id: 0, name: alice.name, host: true, friendCode: alice.code },
    { ...base, id: 1, name: social.name, host: false, friendCode: self.code }
  ] });
  assert.deepEqual(together.marks, []);
  assert.equal(social.code, self.code);
  await together.sendInvites([mika]);
  assert.match(social.notice?.text ?? '', /Only the host/);
});

test('a bad room response cannot switch sessions and a failed join restores availability', async (t) => {
  const { together, social, room, channel, calls, wrongRoom, rejectJoin } = await setup(t);
  await social.goOnline();
  wrongRoom();
  channel.onmessage(request);
  await together.answer(request, true);
  assert.equal(calls.includes('room_join'), false);
  assert.equal(social.code, self.code);
  await together.join(self.code);
  assert.equal(calls.includes('room_join'), false);
  assert.equal(social.code, self.code);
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
  assert.deepEqual(together.marks, []);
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
  emit({ type: 'peerJoined', id: 5, name: 'Stranger' });
  room.load(media(), 0);
  await settle();
  together.syncRoom();
  assert.deepEqual(followed, ['Sintel']);
  assert.deepEqual(together.marks, []);
  assert.equal(social.notice?.text, 'Sintel was added to your library.');
});
