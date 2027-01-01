import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import {
  MAX_ROOM_MAGNET_BYTES,
  cleanDisplayName,
  parseGuestStatus,
  parseParticipants,
  parseRoomEvent,
  parseRoomMedia,
  parseRoomState,
  roomMediaFrom
} from '$lib/room/protocol';
import { MAGNET, media, roomState } from './room-fakes.ts';

const participant = { id: 1, name: 'Alice', host: false, phase: 'loading', progress: 0.4, confirmed: false, blocking: true };

test('valid room state and optional media fields are copied', () => {
  const state = roomState({ playing: true, position: 12.5, hostTime: 1_000, speed: 1.25 });
  assert.deepEqual(parseRoomState(state), state);
  assert.notEqual(parseRoomState(state), state);
  assert.deepEqual(parseRoomState(roomState({ media: null })), roomState({ media: null }));
  const { anilistId: _anilistId, ...withoutAniList } = media();
  assert.deepEqual(parseRoomMedia(withoutAniList), withoutAniList);
  assert.deepEqual(parseRoomMedia({ ...media(), imageUrl: '/poster.png' })?.imageUrl, '/poster.png');
  assert.deepEqual(parseRoomMedia({ ...media(), imageUrl: '' })?.imageUrl, '');
});

test('only room playback opts into the shared seeder estimate and unknown differs from zero', () => {
  const source = { ...media(), seeders: 0 };
  assert.deepEqual(roomMediaFrom(source), media());
  assert.deepEqual(roomMediaFrom(source, { includeSeeders: true }), source);
  assert.deepEqual(parseRoomMedia(source), source);
  for (const seeders of [-1, 0.5, 2 ** 32, '9']) assert.equal(parseRoomMedia({ ...source, seeders }), null);
});

test('guest and roster transfer reports accept zero, reject malformed fields and never carry addresses', () => {
  const transfer = { peers: 0, downloadMbps: 0 };
  const status = { epoch: 2, phase: 'loading', progress: null, confirmed: false, transfer };
  assert.deepEqual(parseGuestStatus(status), status);
  assert.deepEqual(parseParticipants([{ ...participant, transfer }]), [{ ...participant, transfer }]);
  const invalid = [{ peers: -1 }, { peers: 1.5 }, { peers: 2 ** 32 }, { downloadMbps: NaN }, { downloadMbps: -1 },
    { downloadMbps: 1_000_001 }, { address: '127.0.0.1' }];
  for (const patch of invalid) {
    assert.equal(parseGuestStatus({ ...status, transfer: { ...transfer, ...patch } }), null);
    assert.equal(parseParticipants([{ ...participant, transfer: { ...transfer, ...patch } }]), null);
  }
  assert.equal(parseGuestStatus({ ...status, phase: 'away' }), null);
});

test('the room parser accepts guest readiness and participants', () => {
  const status = { epoch: 2, phase: 'ready', progress: null, confirmed: false };
  assert.deepEqual(parseGuestStatus(status), status);
  assert.deepEqual(parseParticipants([participant]), [participant]);
});

test('an episode request becomes room media without its extra fields, or nothing when invalid', () => {
  const request = { ...media(), magnet: ` ${MAGNET}\n`, imageUrl: '', day: 'Monday', airingTime: '15:00' };
  assert.deepEqual(roomMediaFrom(request), { ...media(), imageUrl: '' });
  const { anilistId: _anilistId, ...withoutAniList } = media();
  assert.deepEqual(roomMediaFrom({ ...media(), anilistId: null as unknown as number }), withoutAniList);
  assert.equal(roomMediaFrom({ ...media(), slug: 'Not A Slug' }), null);
  assert.equal(roomMediaFrom({ ...media(), magnet: 'https://example.com/video.mkv' }), null);
});

const validEvents = [
  { type: 'peerJoined', id: 1, person: 1, name: 'Alice' },
  { type: 'peerJoined', id: 2, person: 0, name: 'Host' },
  { type: 'peerLeft', id: 1, reason: 'lost' },
  { type: 'peerStatus', id: 1, status: { epoch: 1, phase: 'loading', progress: 0.5, confirmed: false } },
  { type: 'peerPing', id: 1, pingId: 3, sentAt: 10 },
  { type: 'inviteChanged', invite: previewInvite(PREVIEW_PEOPLE.host) },
  { type: 'state', state: roomState() },
  { type: 'roster', participants: [participant] },
  { type: 'pong', pingId: 3, sentAt: 10, hostTime: 20 },
  { type: 'link', status: 'reconnecting' },
  { type: 'route', id: 0, route: 'direct' },
  { type: 'closed', reason: 'hostLost' }
];

test('room payloads reject required and optional fields inherited from another object', () => {
  const valid = roomState();
  assert.equal(parseRoomState(Object.create(valid)), null);
  const own = media();
  delete own.anilistId;
  assert.ok(parseRoomMedia(own));
  assert.equal(parseRoomMedia(Object.setPrototypeOf(own, { anilistId: 7 })), null);
});

test('room events are narrowed by type and reject extra fields', () => {
  for (const event of validEvents) {
    assert.deepEqual(parseRoomEvent(event), event, event.type);
    assert.equal(parseRoomEvent({ ...event, extra: 1 }), null, `${event.type} with an extra field`);
  }
});

test('unexpected room messages and invalid payloads are rejected', () => {
  assert.equal(parseRoomEvent({ type: 'inviteChanged', invite: 'sproom2:abc@relay' }), null);
  assert.equal(parseRoomEvent({ type: 'chat', text: 'hi' }), null);
  assert.equal(parseRoomEvent({ id: 1, name: 'Alice' }), null);
  assert.equal(parseRoomEvent(null), null);
  assert.equal(parseRoomEvent('state'), null);
  assert.equal(parseRoomEvent({ type: 'peerJoined', id: 0, person: 0, name: 'Alice' }), null);
  assert.equal(parseRoomEvent({ type: 'peerJoined', id: 1, person: 1, name: '' }), null);
  assert.equal(parseRoomEvent({ type: 'closed', reason: 'bored' }), null);
  assert.equal(parseRoomEvent({ type: 'inviteChanged', invite: 'https://example.com' }), null);
  assert.equal(parseRoomEvent({ type: 'state', state: { ...roomState(), extra: true } }), null);
});

function rejectStates(patches: Record<string, unknown>[]) {
  for (const patch of patches) {
    assert.equal(parseRoomState({ ...roomState(), ...patch }), null, JSON.stringify(patch));
  }
}

test('room state rejects non-finite numbers, bad counters, and unsupported speeds', () => {
  rejectStates([
    { seq: -1 },
    { seq: 1.5 },
    { epoch: Number.NaN },
    { mediaSeq: '1' },
    { position: Number.POSITIVE_INFINITY },
    { position: -1 },
    { position: 86_401 },
    { hostTime: Number.NaN },
    { speed: 3 },
  ]);
});

test('the room stage must match playback, media and speed', () => {
  rejectStates([
    { playing: 1 },
    { playing: true, media: null },
    { stage: 'waiting' },
    { stage: 'check', playing: true },
    { stage: 'preparing', media: null }
  ]);
  const { speed: _speed, ...missingSpeed } = roomState();
  assert.equal(parseRoomState(missingSpeed), null);
});

function rejectMedia(patches: Record<string, unknown>[]) {
  for (const patch of patches) {
    assert.equal(parseRoomMedia({ ...media(), ...patch }), null, JSON.stringify(patch).slice(0, 60));
  }
}

test('room media requires a valid bounded magnet', () => {
  rejectMedia([
    { magnet: 'https://example.com/file.torrent' },
    { magnet: 'magnet:?dn=NoHash' },
    { magnet: 'magnet:?xt=urn:btih:nothex' },
    { magnet: `${MAGNET}&dn=${'a'.repeat(MAX_ROOM_MAGNET_BYTES)}` },
  ]);
});

test('room media rejects unsafe titles and malformed episode metadata', () => {
  rejectMedia([
    { title: '' },
    { title: 'a'.repeat(201) },
    { title: 'bad\u0000title' },
    { episode: '1'.repeat(17) },
    { slug: 'Not A Slug' },
    { slug: 'a'.repeat(121) },
    { quality: '1080p-extra' },
    { anilistId: 0 },
    { anilistId: 1.5 },
    { extra: true }
  ]);
});

test('room media rejects unsafe or oversized image URLs', () => {
  rejectMedia([
    { imageUrl: 'http://example.com/a.jpg' },
    { imageUrl: '//example.com/a.jpg' },
    { imageUrl: 'javascript:alert(1)' },
    { imageUrl: `https://example.com/${'a'.repeat(500)}` },
  ]);
});

test('statuses and rosters reject invalid phases, progress, and oversized rosters', () => {
  assert.equal(parseGuestStatus({ epoch: 1, phase: 'sleeping', progress: null, confirmed: false }), null);
  assert.equal(parseGuestStatus({ epoch: 1, phase: 'ready', progress: 1.2 }), null);
  assert.equal(parseGuestStatus({ epoch: 1, phase: 'ready' }), null);
  assert.equal(parseParticipants({}), null);
  assert.equal(parseParticipants([{ ...participant, host: true }]), null);
  assert.equal(parseParticipants([participant, participant]), null);
  assert.equal(parseParticipants([{ ...participant, name: 'a'.repeat(25) }]), null);
  assert.equal(
    parseParticipants(Array.from({ length: 9 }, (_, id) => ({ ...participant, id: id + 1 }))),
    null
  );
});

test('display names are cleaned, capped, and never empty', () => {
  assert.equal(cleanDisplayName('  Alice\u0007\n  Liddell '), 'Alice Liddell');
  assert.equal(cleanDisplayName('\u0000 \t'), 'Guest');
  assert.equal(cleanDisplayName('a'.repeat(40)).length, 24);
});

test('event type names must identify an actual room message parser', () => {
  for (const type of ['constructor', 'toString', '__proto__', 'hasOwnProperty', ['link']]) {
    assert.equal(parseRoomEvent({ type, status: 'connected' }), null);
  }
});
