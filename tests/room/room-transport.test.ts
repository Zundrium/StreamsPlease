import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import { callPreviewBackend } from '$lib/backend/preview/handlers';
import { TV_CODE } from '$lib/backend/preview/devices';
import { PreviewRoom } from '$lib/backend/preview/room';
import type { BackendCall } from '$lib/backend/command-contract';
import { parseRoomEvent, type RoomChannel, type RoomEvent } from '$lib/room/protocol';
import { BackendRoomTransport } from '$lib/room/transport';
import { FakeTime, media, openChannel, roomState, settle } from './room-fakes.ts';

type Call = { name: string; args: unknown };

function backend(calls: Call[], fail: boolean): BackendCall {
  const call = (async (name: string, args?: unknown) => {
    calls.push({ name, args });
    if (fail) throw new Error('offline');
    if (name === 'room_host') return { invite: previewInvite(PREVIEW_PEOPLE.host) };
    if (name === 'room_join' || name === 'room_tv_receive') return { selfId: 1, hostName: 'Host' };
    return undefined;
  }) as BackendCall;
  return call;
}

function setupTransport(fail = false) {
  const calls: Call[] = [];
  const channels: RoomChannel[] = [];
  const events: RoomEvent[] = [];
  const errors: unknown[] = [];
  const transport = new BackendRoomTransport({
    call: backend(calls, fail),
    createChannel: () => openChannel(channels),
    onEvent: (event) => events.push(event),
    onError: (reason) => errors.push(reason)
  });
  return { transport, calls, channels, events, errors };
}

test('the transport narrows channel events and drops malformed ones', async () => {
  const { transport, calls, channels, events } = setupTransport();

  assert.deepEqual(await transport.host('Sem'), { invite: previewInvite(PREVIEW_PEOPLE.host) });
  channels[0].onmessage({ type: 'peerJoined', id: 1, person: 1, name: 'Alice' });
  channels[0].onmessage({ type: 'peerJoined', id: 1, person: 1, name: 'Alice', admin: true });
  channels[0].onmessage({ type: 'peerJoined', id: 0, person: 0, name: 'Alice' });
  channels[0].onmessage('closed');

  assert.deepEqual(events, [{ type: 'peerJoined', id: 1, person: 1, name: 'Alice' }]);
  assert.deepEqual(calls[0], { name: 'room_host', args: { name: 'Sem', onEvent: channels[0] } });
});

test('the transport ignores a channel that a newer room replaced', async () => {
  const { transport, channels, events } = setupTransport();
  await transport.host('Sem');
  await transport.join(previewInvite(PREVIEW_PEOPLE.host), 'Sem');

  channels[0].onmessage({ type: 'closed', reason: 'ended' });
  channels[1].onmessage({ type: 'link', status: 'connected' });
  await transport.leave();
  channels[1].onmessage({ type: 'closed', reason: 'hostLost' });

  assert.deepEqual(events, [{ type: 'link', status: 'connected' }]);
});

test('the transport ignores sends outside a room', () => {
  const idle = setupTransport();
  idle.transport.send({ type: 'ping', pingId: 1, sentAt: 5 });
  assert.deepEqual(idle.calls, []);
});

test('the TV accepts only QR modules from the active attempt and clears them after a scan', async () => {
  const { transport, calls, channels } = setupTransport();
  const codes: Array<string | null> = [];
  const modules = '1'.repeat(21 * 21);
  await transport.join({ onCode: code => codes.push(code) }, 'TV');
  assert.equal(calls[0].name, 'room_tv_receive');
  const code = channels[1];
  for (const invalid of ['', '1'.repeat(22 ** 2), 'a'.repeat(21 ** 2), modules + '1']) code.onmessage({ modules: invalid });
  code.onmessage({ modules, code: 'private' });
  code.onmessage(null);
  await transport.leave();
  code.onmessage({ modules });
  assert.deepEqual(codes, [modules, null]);
});

test('the transport reports a failed room send', async () => {
  const failing = setupTransport(true);
  await assert.rejects(failing.transport.host('Sem'));
  failing.transport.send({ type: 'ping', pingId: 1, sentAt: 5 });
  await settle();

  assert.deepEqual(failing.calls.at(-1), {
    name: 'room_send',
    args: { message: { type: 'ping', pingId: 1, sentAt: 5 } }
  });
  assert.equal(failing.errors.length, 1);
});

function setupPreview() {
  const time = new FakeTime();
  const room = new PreviewRoom(media(), time.read, time.setTimer);
  const events: RoomEvent[] = [];
  const channel: RoomChannel = {
    onmessage: (value) => {
      const event = parseRoomEvent(value);
      assert.ok(event, `the preview emitted an invalid event: ${JSON.stringify(value)}`);
      events.push(event);
    }
  };
  const ofType = <T extends RoomEvent['type']>(type: T) =>
    events.filter((event): event is Extract<RoomEvent, { type: T }> => event.type === type);
  return { time, room, events, channel, ofType };
}

async function previewHost() {
  const fixture = setupPreview();
  const { time, room, channel, ofType } = fixture;
  assert.match(room.host({ name: 'Sem', onEvent: channel }).invite, /^sproom2:/);
  await time.advance(2_000);
  assert.deepEqual(
    ofType('peerJoined').map((event) => event.name),
    ['Alice', 'Mika']
  );
  return fixture;
}

test('the TV preview expires unused codes and cancels pending offers on leave', async () => {
  const { time, room, channel } = setupPreview();
  const codes: RoomChannel[] = [];
  const offer = () => room.receiveTv({ onCode: openChannel(codes), onEvent: channel });
  const expired = assert.rejects(offer(), /expired/);
  await time.advance(300_000);
  await expired;
  const cancelled = assert.rejects(offer(), /cancelled/);
  room.leave();
  await cancelled;
});

test('guests and hosts can send their own room to a TV using a TV code', () => {
  const { room, channel } = setupPreview();
  const invite = previewInvite(PREVIEW_PEOPLE.host);
  assert.throws(() => room.sendTv(TV_CODE), /not in a room/);
  const hosted = room.host({ name: 'Sem', onEvent: channel });
  assert.equal(room.sendTv(TV_CODE), hosted.invite);
  room.join({ invite, name: 'Sem', onEvent: channel });
  assert.throws(() => room.sendTv(invite), /QR code/);
  assert.equal(room.sendTv(TV_CODE), invite);
});

async function loadPreviewGuests() {
  const fixture = await previewHost();
  const { time, room, ofType } = fixture;
  room.send({ message: { type: 'state', state: roomState({ epoch: 4 }) } });
  await time.advance(5_000);
  assert.deepEqual(
    [1, 2].map((id) => ofType('peerStatus').findLast((event) => event.id === id)?.status.phase),
    ['ready', 'loading']
  );
  await time.advance(5_000);
  return fixture;
}

test('the preview host room gains guests that load every new epoch', async () => {
  const { ofType } = await loadPreviewGuests();
  const statuses = ofType('peerStatus');
  for (const id of [1, 2]) {
    const phases = statuses.filter((event) => event.id === id).map((event) => event.status.phase);
    assert.equal(phases[0], 'loading');
    assert.equal(phases.at(-1), 'ready');
  }
  assert.ok(statuses.every((event) => event.status.epoch === 4));
});

test('a preview host can only remove a connected guest once', async () => {
  const { time, room, ofType } = await loadPreviewGuests();
  room.remove({ id: 2 });
  await time.advance(0);
  assert.deepEqual(ofType('peerLeft'), [{ type: 'peerLeft', id: 2, reason: 'removed' }]);
  assert.throws(() => room.remove({ id: 2 }));
});

async function joinPreview() {
  const fixture = setupPreview();
  const { time, room, channel, ofType } = fixture;
  assert.throws(() => room.join({ invite: 'nope', name: 'Sem', onEvent: channel }));
  assert.deepEqual(room.join({ invite: previewInvite(PREVIEW_PEOPLE.host), name: ' Sem ', onEvent: channel }), {
    selfId: 1,
    hostName: 'Preview host'
  });
  await time.advance(0);
  assert.equal(ofType('state')[0].state.playing, false);
  assert.equal(ofType('roster')[0].participants[1].name, 'Sem');
  return fixture;
}

type Preview = ReturnType<typeof setupPreview>;

async function startGuest({ time, room, ofType }: Preview) {
  room.send({ message: { type: 'ping', pingId: 3, sentAt: time.now } });
  room.send({ message: { type: 'status', status: { epoch: 1, phase: 'ready', progress: null, confirmed: false } } });
  await time.advance(1_000);
  const started = ofType('state').at(-1)!.state;
  assert.equal(ofType('pong')[0].pingId, 3);
  assert.equal(started.playing, true);
  assert.ok(started.hostTime > time.now - 1_000);
}

async function bufferGuest({ time, room, ofType }: Preview) {
  room.send({ message: { type: 'status', status: { epoch: 1, phase: 'loading', progress: null, confirmed: false } } });
  await time.advance(0);
  assert.equal(ofType('state').at(-1)!.state.playing, false);
  assert.equal(ofType('roster').at(-1)!.participants[1].blocking, true);
  room.send({ message: { type: 'status', status: { epoch: 1, phase: 'ready', progress: null, confirmed: false } } });
  await time.advance(1_000);
  assert.equal(ofType('state').at(-1)!.state.playing, true);
}

async function leavePreview({ time, room, ofType }: Preview) {
  room.leave();
  const count = ofType('state').length;
  await time.advance(60_000);
  assert.equal(ofType('state').length, count);
  assert.throws(() => room.send({ message: { type: 'ping', pingId: 4, sentAt: time.now } }));
}

test('the preview guest room starts once the guest is ready, then pauses and seeks', async () => {
  const fixture = await joinPreview();
  const { time, ofType } = fixture;
  await startGuest(fixture);
  await bufferGuest(fixture);
  await time.advance(30_000);
  const sought = ofType('state').at(-1)!.state;
  assert.equal(sought.playing, false);
  assert.equal(sought.epoch, 2);
  assert.ok(sought.position > 60);
  await leavePreview(fixture);
});

test('the browser preview implements every room command', async () => {
  const channel: RoomChannel = { onmessage: () => undefined };
  const { invite } = await callPreviewBackend('room_host', { name: 'Sem', onEvent: channel });
  assert.match(invite, /^sproom2:/);
  await callPreviewBackend('room_lock', { locked: true });
  await assert.rejects(callPreviewBackend('room_remove', { id: 9 }));
  await callPreviewBackend('room_leave');
  await assert.rejects(callPreviewBackend('room_send', { message: { type: 'ping', pingId: 1, sentAt: 1 } }));
});
