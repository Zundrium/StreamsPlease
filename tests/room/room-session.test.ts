import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import type { Participant, RoomEvent } from '$lib/room/protocol';
import { RoomSession, type RoomSessionOptions, type RoomSessionTransport } from '$lib/room/session.svelte';
import { newRoomName } from '$lib/room/name';
import type { RoomHostResult, RoomJoinResult, RoomTarget } from '$lib/room/results';
import { FakePlayer, FakeTime, FakeTransport, localPlayback, media, roomState, settle } from './room-fakes.ts';

const INVITE = previewInvite(PREVIEW_PEOPLE.host);
const HOST: Participant = { id: 0, name: 'Host', host: true, phase: 'ready', progress: null, confirmed: false, blocking: false };

class FakeSessionTransport extends FakeTransport implements RoomSessionTransport {
  hosting = Promise.withResolvers<RoomHostResult>();
  joining = Promise.withResolvers<RoomJoinResult>();
  joined: string[] = [];
  removed: number[] = [];
  locks: boolean[] = [];
  failCommands = false;
  left = 0;
  emit: (event: RoomEvent) => void = () => undefined;
  failSend: (reason: unknown) => void = () => undefined;

  readonly connect = (onEvent: (event: RoomEvent) => void, onError: (reason: unknown) => void) => {
    this.emit = onEvent;
    this.failSend = onError;
    return this;
  };

  host(): Promise<RoomHostResult> {
    this.hosting = Promise.withResolvers<RoomHostResult>();
    return this.hosting.promise;
  }

  join(invite: RoomTarget, name: string): Promise<RoomJoinResult> {
    assert.ok(typeof invite === 'string');
    this.joined = [invite, name];
    this.joining = Promise.withResolvers<RoomJoinResult>();
    return this.joining.promise;
  }

  async remove(id: number): Promise<void> {
    if (this.failCommands) throw new Error('That guest is no longer in the room.');
    this.removed.push(id);
  }

  async lock(locked: boolean): Promise<void> {
    if (this.failCommands) throw new Error('offline');
    this.locks.push(locked);
  }

  async leave(): Promise<void> {
    this.left += 1;
  }
}

function setup(options: Pick<RoomSessionOptions, 'keepOnHostLoss' | 'onLeave'> = {}) {
  const time = new FakeTime();
  const transport = new FakeSessionTransport();
  const player = new FakePlayer(time);
  const session = new RoomSession({
    ...options,
    port: player,
    createTransport: transport.connect,
    now: time.read,
    setTimer: time.setTimer
  });
  player.listener = (local) => session.localChanged(local);
  const names = () => session.roster.map((participant) => participant.name);
  return { time, transport, player, session, names };
}

type SessionRoom = ReturnType<typeof setup>;

async function host(room: SessionRoom) {
  const hosting = room.session.host('Sem');
  assert.equal(room.session.role, 'connecting');
  room.transport.hosting.resolve({ invite: INVITE });
  assert.equal(await hosting, true);
}

async function join(room: SessionRoom) {
  const joining = room.session.join(INVITE, 'Sem');
  room.transport.joining.resolve({ selfId: 1, hostName: 'Host' });
  assert.equal(await joining, true);
}

test('a nearby host can join a TV before the relay publishes an invite', async () => {
  const { session, transport } = setup();
  const start = session.host('Sem', true, true);
  transport.hosting.resolve({ invite: '' });
  assert.equal(await start, true);
  assert.equal(session.invite, '');
  await session.useRemote(null);
  assert.equal(session.remote, true);
  transport.emit({ type: 'inviteChanged', invite: INVITE });
  assert.equal(session.invite, INVITE);
  session.watchHere();
  assert.equal(session.remote, false);
  session.dispose();
});

test('a missing relay invite is rejected for normal hosting and for guest remote access', async () => {
  const room = setup();
  const start = room.session.host('Sem');
  room.transport.hosting.resolve({ invite: '' });
  assert.equal(await start, false);
  await join(room);
  await room.session.useRemote(null);
  assert.equal(room.session.remote, false);
  room.session.dispose();
});

test('one host gets a fresh room name on every new room without using a pass or invite', async () => {
  const room = setup();
  await host(room);
  const first = room.session.hostName;
  assert.match(first, /^Sem · [A-Z2-9]{6}$/);
  await room.session.leave();
  assert.equal(room.session.hostName, '');
  await host(room);
  assert.notEqual(room.session.hostName, first);
  assert.equal([...newRoomName('🎬'.repeat(30))].length, 24);
});

async function tvHost() {
  const room = setup();
  await host(room);
  room.transport.emit({ type: 'peerJoined', id: 8, person: 0, name: 'TV' });
  await room.session.useRemote(INVITE);
  room.session.setAttached(false);
  room.session.load(media(), 123);
  const status = { epoch: 1, phase: 'ready' as const, progress: null, confirmed: false };
  room.transport.emit({ type: 'peerStatus', id: 8, status });
  await room.time.advance(1_000);
  return room;
}

test('a remote host maintains a clock without a phone player and forwards play and pause while hidden', async () => {
  const { session, transport, time, player } = await tvHost();
  await time.advance(45_000);
  assert.equal(session.roomState?.playing, true);
  assert.ok(session.position > 167);
  transport.emit({ type: 'peerPlayback', id: 8, playing: false });
  const position = session.position;
  await time.advance(4_000);
  assert.equal(session.position, position);
  transport.emit({ type: 'peerPlayback', id: 8, playing: true });
  await time.advance(3_000);
  assert.ok(session.position > position + 2);
  assert.deepEqual(player.calls, ['stop']);
});

test('a remote host keeps time through a short connection loss and respects pause', async () => {
  const { session, transport, time } = await tvHost();
  const before = session.position;
  transport.emit({ type: 'peerLeft', id: 8, reason: 'lost' });
  await time.advance(12_000);
  assert.ok(session.roomState?.playing);
  assert.ok(session.position > before + 11);
  session.pause();
  const paused = session.position;
  transport.emit({ type: 'peerJoined', id: 8, person: 0, name: 'TV' });
  await time.advance(31_000);
  assert.equal(session.position, paused);
  assert.equal(session.wantsPlay, false);
});

test('the remote clock stops waiting for a lost TV after the reconnect window', async () => {
  const { session, transport, time } = await tvHost();
  transport.emit({ type: 'peerLeft', id: 8, reason: 'lost' });
  await time.advance(31_000);
  assert.equal(session.roomState?.playing, false);
  assert.equal(session.wantsPlay, true);
  assert.equal(session.remote, true);
});

test('the host can resume local viewing at the TV position after remote playback', async () => {
  const { session, player, time } = await tvHost();
  await time.advance(15_000);
  const position = session.position;
  session.watchHere();
  await settle();
  assert.equal(session.remote, false);
  assert.equal(session.role, 'host');
  assert.ok(player.calls.includes(`load:01@${position}`), JSON.stringify(player.calls));
});

async function hostWithGuest() {
  const room = setup();
  await host(room);
  assert.equal(room.session.role, 'host');
  assert.equal(room.session.invite, INVITE);
  assert.deepEqual(room.names(), ['Sem']);
  room.transport.emit({ type: 'peerJoined', id: 1, person: 1, name: 'Alice' });
  room.transport.emit({ type: 'route', id: 1, route: 'relay' });
  assert.deepEqual(room.names(), ['Sem', 'Alice']);
  assert.deepEqual(room.session.routes, { 1: 'relay' });
  return room;
}

function checkExtraDeviceRoute(room: SessionRoom) {
  room.transport.emit({ type: 'peerJoined', id: 2, person: 0, name: 'Sem' });
  room.transport.emit({ type: 'route', id: 2, route: 'direct' });
  assert.deepEqual(room.names(), ['Sem', 'Alice']);
  assert.deepEqual(room.session.routes, { 1: 'relay' });
  room.transport.emit({ type: 'peerLeft', id: 2, reason: 'left' });
  assert.equal(room.session.ownDevice, null);
}

async function startRoomEpisode(room: SessionRoom) {
  const request = { ...media(), magnet: ` ${media().magnet} `, day: 'Monday' };
  assert.equal(room.session.load(request, 42), true);
  await settle();
  assert.equal(room.player.calls[0], 'load:01@42');
  assert.deepEqual(room.session.roomState?.media, media());
  assert.equal(room.session.wantsPlay, true);
  assert.deepEqual(room.transport.last('state')?.state.media, media());
}

test('hosting connects, tracks guests and routes, and loads an episode for the room', async () => {
  const room = await hostWithGuest();
  checkExtraDeviceRoute(room);
  await startRoomEpisode(room);
  room.session.pause();
  assert.equal(room.session.wantsPlay, false);
  room.transport.emit({ type: 'peerLeft', id: 1, reason: 'left' });
  assert.deepEqual(room.names(), ['Sem']);
  assert.deepEqual(room.session.routes, {});
});

test('hosting adopts the playing episode and refuses media the room would reject', async () => {
  const room = setup();
  await host(room);
  room.session.adopt(media(), localPlayback({ paused: false, position: 100, sampledAt: room.time.now }), 1.25);
  await settle();
  assert.equal(room.session.roomState?.playing, true);
  assert.equal(room.session.roomState?.position, 100);
  assert.equal(room.session.roomState?.speed, 1.25);
  assert.ok(!room.player.calls.some((call) => call.startsWith('load')));

  const { seq } = room.session.roomState!;
  assert.equal(room.session.load({ ...media('02'), slug: 'Not A Slug' }, 0), false);
  assert.equal(room.session.error, 'This episode cannot be shared with the room.');
  assert.equal(room.session.roomState?.seq, seq);
});

async function groupRoom() {
  const room = setup();
  await host(room);
  assert.equal(room.session.waitingLabel, '');
  room.transport.emit({ type: 'peerJoined', id: 1, person: 1, name: 'Alice' });
  room.transport.emit({ type: 'peerJoined', id: 2, person: 2, name: 'Mika' });
  room.transport.emit({ type: 'peerJoined', id: 3, person: 3, name: 'Noor' });
  assert.equal(room.session.waitingLabel, '');
  return room;
}

async function waitForGuests(room: SessionRoom) {
  room.session.load(media(), 0);
  await settle();
  assert.equal(room.session.waitingLabel, 'Waiting for you and 3 others');
  room.player.ready();
  await room.time.advance(1_500);
  assert.equal(room.session.waitingLabel, 'Waiting for Alice and 2 others');
  assert.equal(room.session.canPlayAnyway, true);
}

function readyExceptAlice(room: SessionRoom) {
  const { epoch } = room.session.roomState!;
  for (const id of [2, 3]) {
    room.transport.emit({ type: 'peerStatus', id, status: { epoch, phase: 'ready', progress: null, confirmed: false } });
  }
  assert.equal(room.session.waitingLabel, 'Waiting for Alice');
  assert.equal(room.session.roomState?.playing, false);
}

test('the host sees who holds the room, can play anyway, and can stop for everyone', async () => {
  const room = await groupRoom();
  await waitForGuests(room);
  readyExceptAlice(room);
  room.session.playAnyway();
  await room.time.advance(1_000);
  assert.equal(room.session.waitingLabel, '');
  assert.equal(room.session.canPlayAnyway, false);
  assert.equal(room.session.roomState?.playing, true);
  room.session.stop();
  await settle();
  assert.equal(room.session.roomState?.media, null);
  assert.equal(room.player.calls.at(-1), 'stop');
});

async function lockedRoom() {
  const room = setup();
  await room.session.setLocked(true);
  await room.session.remove(1);
  assert.deepEqual([room.transport.locks, room.transport.removed, room.session.locked], [[], [], false]);

  await host(room);
  await room.session.setLocked(true);
  await room.session.remove(1);
  assert.deepEqual([room.transport.locks, room.transport.removed, room.session.locked], [[true], [1], true]);
  return room;
}

test('the host removes guests and locks the room, and a failure restores the lock', async () => {
  const room = await lockedRoom();
  room.transport.failCommands = true;
  await room.session.setLocked(false);
  assert.equal(room.session.locked, true);
  assert.equal(room.session.error, 'offline');
  await room.session.remove(1);
  assert.equal(room.session.error, 'That guest is no longer in the room.');

  await room.session.leave();
  assert.equal(room.session.locked, false);
});

async function waitingGuest() {
  const room = setup();
  await join(room);
  const self: Participant = { id: 1, name: 'Sem', host: false, phase: 'loading', progress: 0.4, confirmed: false, blocking: true };
  room.transport.emit({ type: 'state', state: roomState() });
  room.transport.emit({ type: 'roster', participants: [HOST, self] });
  assert.equal(room.session.waitingLabel, 'Waiting for you');
  assert.equal(room.session.canPlayAnyway, false);
  return room;
}

test('a guest is named in the waiting label and asks the host to queue an episode', async () => {
  const room = await waitingGuest();
  assert.equal(room.session.enqueue(media('02')), true);
  assert.deepEqual(room.transport.last('enqueue'), { type: 'enqueue', media: media('02') });
  assert.equal(room.session.enqueue({ ...media('03'), magnet: 'nope' }), false);
  assert.notEqual(room.session.error, '');
  room.session.dismissNotice();
  assert.equal(room.session.error, '');

  room.transport.emit({ type: 'closed', reason: 'ended' });
  room.session.dismissNotice();
  assert.equal(room.session.closeReason, null);
});

async function joinDuringEvents() {
  const room = setup();
  const joining = room.session.join(` ${INVITE} `, 'Sem');
  room.transport.emit({ type: 'link', status: 'connected' });
  room.transport.emit({ type: 'state', state: roomState({ position: 42 }) });
  room.transport.emit({ type: 'roster', participants: [HOST] });
  room.transport.emit({ type: 'route', id: 0, route: 'direct' });
  assert.equal(room.session.role, 'connecting');
  assert.deepEqual(room.names(), []);
  assert.deepEqual(room.transport.sent, []);
  room.transport.joining.resolve({ selfId: 1, hostName: 'Host' });
  assert.equal(await joining, true);
  return room;
}

test('a guest buffers events until the join resolves, then follows the room', async () => {
  const room = await joinDuringEvents();
  assert.deepEqual(room.transport.joined, [INVITE, 'Sem']);
  assert.equal(room.session.role, 'guest');
  assert.equal(room.session.selfId, 1);
  assert.equal(room.session.hostName, 'Host');
  assert.equal(room.session.roomState?.position, 42);
  assert.deepEqual(room.names(), ['Host']);
  assert.deepEqual(room.session.routes, { 0: 'direct' });
  assert.deepEqual(room.player.calls, ['load:01@42']);
  assert.equal(room.transport.last('status')?.status.phase, 'loading');

  room.transport.emit({ type: 'link', status: 'reconnecting' });
  assert.equal(room.session.link, 'reconnecting');
});

test('a guest that is away loads the room media only after it returns', async () => {
  const room = setup();
  room.session.setAttached(false);
  await join(room);
  room.transport.emit({ type: 'state', state: roomState() });
  await settle();
  assert.deepEqual(room.player.calls, []);
  assert.equal(room.transport.last('status')?.status.phase, 'away');

  room.session.setAttached(true);
  assert.deepEqual(room.player.calls, ['load:01@0']);
});

async function followingGuest(room = setup()) {
  await join(room);
  room.transport.emit({ type: 'state', state: roomState({ speed: 1.5 }) });
  await settle();
  return room;
}

async function remoteGuest() {
  const room = await followingGuest();
  await room.session.useRemote(INVITE);
  await settle();
  assert.equal(room.session.remote, true);
  assert.equal(room.player.calls.at(-1), 'stop');
  assert.equal(room.transport.last('status')?.status.phase, 'away');
  return room;
}

test('the phone in remote mode sends only explicit commands and stays detached after sleep', async () => {
  const { session, transport, time } = await remoteGuest();
  session.setAttached(false);
  await time.advance(30_000);
  session.setAttached(true);
  assert.deepEqual(transport.of('playback'), []);
  session.pause();
  await time.advance(500);
  session.play();
  assert.deepEqual(transport.of('playback').map(request => request.playing), [false, true]);
});

test('remote mode avoids the next torrent until the phone also chooses to watch', async () => {
  const { session, transport, player } = await remoteGuest();
  transport.emit({ type: 'state', state: roomState({ seq: 2, epoch: 2, mediaSeq: 2, media: media('02') }) });
  await settle();
  assert.equal(player.calls.at(-1), 'stop');
  assert.equal(transport.last('status')?.status.phase, 'away');
  session.watchHere();
  await settle();
  assert.equal(session.remote, false);
  assert.ok(player.calls.includes('load:02@0'));
});

test('the phone rejoins as a remote before processing buffered room state', async () => {
  const { session, transport, player } = await remoteGuest();
  transport.emit({ type: 'closed', reason: 'hostLost' });
  const reconnect = session.reconnectRemote('Sem');
  await settle();
  assert.deepEqual(transport.joined, [INVITE, 'Sem']);
  transport.emit({ type: 'state', state: roomState({ playing: true }) });
  transport.joining.resolve({ selfId: 1, hostName: 'Host' });
  assert.equal(await reconnect, true);
  assert.equal(session.remote, true);
  assert.equal(transport.last('status')?.status.phase, 'away');
  assert.equal(player.calls.filter(call => call.startsWith('load:')).length, 1);
});

test('a remote forgets the room pass on removal, room end or a deliberate exit', async () => {
  for (const reason of ['removed', 'ended', 'failed', null] as const) {
    const { session, transport } = await remoteGuest();
    if (reason) transport.emit({ type: 'closed', reason });
    else await session.leave();
    assert.equal(session.remote, false);
    assert.equal(await session.reconnectRemote('Sem'), false);
  }
});

async function tvGuest(calls: string[]) {
  return followingGuest(setup({
    keepOnHostLoss: episode => {
      calls.push(episode.episode);
      return true;
    },
    onLeave: () => calls.push('stop')
  }));
}

for (const reason of ['ended', 'removed', 'hostLost', 'failed', null] as const) {
  test(`a TV preserves its player only for unexpected host loss (${reason ?? 'Back'})`, async () => {
    const calls: string[] = [];
    const room = await tvGuest(calls);
    room.player.calls.length = 0;
    if (reason) room.transport.emit({ type: 'closed', reason });
    else await room.session.leave();
    const lost = reason === 'hostLost';
    assert.deepEqual(calls, lost ? ['01'] : ['stop']);
    assert.deepEqual(room.player.calls, lost ? ['speed:1.5'] : ['pause', 'speed:1.5']);
  });
}

for (const reason of ['ended', 'removed', 'hostLost', 'failed'] as const) {
  test(`a room closed as ${reason} returns a following guest to solo, paused at the room speed`, async () => {
    const room = await followingGuest();
    room.transport.emit({ type: 'closed', reason });
    assert.equal(room.session.role, 'solo');
    assert.equal(room.session.closeReason, reason);
    assert.equal(room.session.roomState, null);
    assert.deepEqual(room.session.roster, []);
    assert.equal(room.transport.left, 1);
    assert.deepEqual(room.player.calls.slice(-2), ['pause', 'speed:1.5']);

    const sent = room.transport.sent.length;
    await room.time.advance(30_000);
    assert.equal(room.transport.sent.length, sent);
  });
}

test('ending a room leaves the host player alone', async () => {
  const hosted = setup();
  await host(hosted);
  hosted.session.load(media(), 0);
  await settle();
  const calls = hosted.player.calls.length;
  await hosted.session.leave();
  assert.equal(hosted.session.role, 'solo');
  assert.equal(hosted.transport.left, 1);
  assert.equal(hosted.player.calls.length, calls);
});

test('ending an empty room leaves the guest player alone', async () => {
  const joined = setup();
  await join(joined);
  joined.transport.emit({ type: 'state', state: roomState({ media: null }) });
  joined.transport.emit({ type: 'closed', reason: 'ended' });
  await settle();
  assert.deepEqual(joined.player.calls, []);
});

async function cancelHost(room: SessionRoom) {
  const hosting = room.session.host('Sem');
  const pendingHost = room.transport.hosting;
  await room.session.leave();
  assert.equal(room.session.role, 'solo');
  pendingHost.reject(new Error('The room was left before it was ready.'));
  assert.equal(await hosting, false);
  assert.equal(room.session.error, '');
}

test('leaving while connecting ignores the late result', async () => {
  const room = setup();
  await cancelHost(room);
  const joining = room.session.join(INVITE, 'Sem');
  const pendingJoin = room.transport.joining;
  await room.session.leave();
  pendingJoin.resolve({ selfId: 1, hostName: 'Host' });
  assert.equal(await joining, false);
  assert.equal(room.session.role, 'solo');
  assert.equal(room.session.hostName, '');
  assert.deepEqual(room.transport.sent, []);
});

test('a failed join returns to solo with the reason, and a new attempt clears it', async () => {
  const room = setup();
  const joining = room.session.join(INVITE, 'Sem');
  room.transport.joining.reject(new Error('The room is full.'));
  assert.equal(await joining, false);
  assert.equal(room.session.role, 'solo');
  assert.equal(room.session.error, 'The room is full.');

  void room.session.host('Sem');
  assert.equal(room.session.error, '');
  assert.equal(room.session.role, 'connecting');
});

test('send failures surface as the session error only inside a room', async () => {
  const room = setup();
  room.transport.failSend(new Error('offline'));
  assert.equal(room.session.error, '');
  await host(room);
  room.transport.failSend(new Error('offline'));
  assert.equal(room.session.error, 'offline');
});

test('a disposed room ignores events and refuses new connections', async () => {
  const room = setup();
  await host(room);
  room.session.dispose();
  assert.equal(room.session.role, 'solo');
  assert.equal(room.transport.left, 1);

  room.transport.emit({ type: 'peerJoined', id: 1, person: 1, name: 'Alice' });
  assert.deepEqual(room.session.roster, []);
  assert.equal(await room.session.host('Sem'), false);
  assert.equal(await room.session.join(INVITE, 'Sem'), false);
  assert.equal(room.session.role, 'solo');
});

test('disposing while connecting ignores a late welcome', async () => {
  const connecting = setup();
  const joining = connecting.session.join(INVITE, 'Sem');
  const pendingJoin = connecting.transport.joining;
  connecting.session.dispose();
  pendingJoin.resolve({ selfId: 1, hostName: 'Host' });
  assert.equal(await joining, false);
  assert.equal(connecting.session.role, 'solo');
});
