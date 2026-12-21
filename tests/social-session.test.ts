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
import { FakePlayer, FakeTime, media, roomState, settle } from './room-fakes.ts';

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

async function setup(t: TestContext) {
  const values = new Map<string, string>();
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
  const updates: Array<{ name: string; watching: Watching | null }> = [];
  const followed: string[] = [];
  const deferred = new Map<string, (result: FriendStatus | null) => void>();
  let generation = 0;
  let answer = { friend: alice, invite: previewInvite(alice) };
  let failJoin = false;
  const call = (async (command: string, args: { code: string; action: SocialAction; name: string; watching: Watching | null }) => {
    calls.push(command);
    switch (command) {
      case 'social_profile': return { id, friends: [alice, mika] };
      case 'social_update': updates.push(args); return;
      case 'social_online': return self.code;
      case 'social_contact': return new Promise<FriendStatus | null>((resolve) => deferred.set(args.code, resolve));
      case 'social_answer': return answer;
      case 'room_host': return { invite: previewInvite(self) };
      case 'room_join':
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
    follow: (series) => followed.push(series.title),
    playbackGeneration: () => generation,
    showPlayer: async () => undefined, adopt: () => undefined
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
  return {
    room, social, together, player, calls, channel, updates, followed, reply, emit, join, values,
    replacePlayback: () => { generation++; },
    wrongRoom: () => { answer = { friend: alice, invite: previewInvite(mika) }; },
    rejectJoin: () => { failJoin = true; }
  };
}

test('a generated name and opt-in viewing preference persist without opening a connection', async (t) => {
  const { social, calls, updates } = await setup(t);
  assert.deepEqual(calls, ['social_profile']);
  assert.equal(social.name, 'Viewer-' + id.slice(0, 6));
  assert.equal(loadSettings().roomDisplayName, social.name);
  social.rename('   Alex   Blue    ');
  assert.equal(loadSettings().roomDisplayName, 'Alex Blue');
  social.publish(social.name, request.watching);
  await settle();
  assert.deepEqual(updates, [{ name: 'Alex Blue', watching: null }]);
  assert.equal(await social.goOnline(), true);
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
  const { social, together, reply } = await setup(t);
  await social.goOnline();
  together.mark(media(), [other]);
  together.mark(media(), [second, other]);
  together.mark(media(), [second]);
  const refreshing = social.refresh(() => true);
  await together.remove(alice);
  reply(alice);
  reply(mika, status({ ...mika, name: 'New name' }));
  await refreshing;
  assert.equal(social.friend(other), undefined);
  assert.equal(social.presence[other], undefined);
  assert.equal(together.badge(media()), 'New name');
  assert.equal(together.groups(media()).length, 1);
});

test('poster playback waits for acceptance and the right guest, even if another friend joined first', async (t) => {
  const { together, room, player, join, emit, reply, followed } = await setup(t);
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
  assert.equal(player.calls[0], 'load:01@0');
  assert.equal(together.waiting, '');
  assert.deepEqual(followed, ['Sintel']);
  assert.equal(together.badge(media()), 'Alice');
  together.record(media(), 33.6, 200);
  assert.equal(together.resume(media()), 33);
  together.unmark(media(), [other]);
  together.record(media(), 45, 200);
  assert.equal(together.badge(media()), '');
});

test('an early roster message cannot start playback before the answer arrives', async (t) => {
  const { together, player, join, reply, values } = await setup(t);
  const sending = together.sendInvites([alice], invitation);
  await settle();
  join(alice);
  assert.deepEqual(player.calls, []);
  reply(alice);
  await sending;
  await settle();
  together.record(media(), 62, 200);
  assert.equal(together.resume(media()), 62);
  assert.match(values.get('streamsplease.watching.v1.' + id) ?? '', /"position":62/);
  await together.leave();
  together.record(media(), 91, 200);
  const next = together.sendInvites([alice], invitation);
  await settle();
  reply(alice);
  await next;
  join(alice);
  await settle();
  assert.equal(player.calls.filter((call) => call === 'load:01@62').length, 1);
});

test('late arrivals form one group and temporarily missing members do not fork its bookmark', async (t) => {
  const { together, join, emit, reply } = await setup(t);
  const sending = together.sendInvites([alice, mika], invitation);
  await settle();
  reply(alice);
  await settle();
  join(alice);
  together.record(media(), 2, 200);
  reply(mika);
  await sending;
  join(mika, 2);
  together.record(media(), 20, 200);
  assert.equal(together.groups(media()).length, 1);
  assert.deepEqual(together.groups(media())[0].members, [other, second].sort());
  emit({ type: 'peerLeft', id: 2, reason: 'lost' });
  together.record(media(), 30, 200);
  assert.equal(together.groups(media()).length, 1);
  assert.equal(together.groups(media())[0].position, 20);
  join(mika, 2);
  together.record(media(), 31, 200);
  assert.equal(together.resume(media()), 31);
});

test('a previously saved pair survives a larger group invitation for the same show', async (t) => {
  const { together, join, reply } = await setup(t);
  const first = together.sendInvites([alice], invitation);
  await settle();
  reply(alice);
  await first;
  join(alice);
  together.record(media(), 111, 200);
  await together.leave();
  const sending = together.sendInvites([alice, mika], invitation);
  await settle();
  reply(alice);
  await settle();
  join(alice);
  together.record(media(), 5, 200);
  reply(mika);
  await sending;
  join(mika, 2);
  assert.equal(together.groups(media()).length, 2);
  assert.equal(together.groups(media()).find((mark) => mark.members.length === 1)?.position, 111);
});

test('declining a poster invitation leaves no badge, active room or new playback', async (t) => {
  const { together, room, player, reply } = await setup(t);
  const sending = together.sendInvites([alice], invitation);
  await settle();
  reply(alice, null);
  await sending;
  assert.equal(room.role, 'solo');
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

test('an incoming episode invite marks the correct show only after a verified room event', async (t) => {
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
  assert.equal(together.badge(media()), 'Alice');
  assert.equal(social.code, self.code);
  await together.sendInvites([mika]);
  assert.match(social.notice?.text ?? '', /Only the host/);
});

test('a bad room response cannot switch sessions and failed admission tears down the old listener', async (t) => {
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
  assert.equal(room.role, 'solo');
  assert.equal(room.error, 'Locked');
  assert.equal(social.code, '');
  assert.equal(calls.at(-1), 'room_leave');
});
