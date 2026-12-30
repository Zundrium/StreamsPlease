import assert from 'node:assert/strict';
import test from 'node:test';
import type { BackendArgs } from '$lib/backend/command-contract';
import { NearbySession } from '$lib/nearby/session.svelte';
import { formattedCode, type NearbyTarget } from '$lib/nearby/types';
import type { RoomChannel } from '$lib/room/protocol';
import { openChannel } from '../room/room-fakes.ts';
import { fakeBackend } from '../sync/fake-backend.ts';

const tv = { id: 'phone-' + 't'.repeat(52), name: 'Android TV · TTTT', platform: 'tv' };
const phone = { id: 'phone-' + 'h'.repeat(52), name: 'Android phone · HHHH', platform: 'phone' };
const request = 'r'.repeat(52);
const compare = { type: 'compare', name: tv.name, digits: '003512', request };
const dismiss = { type: 'dismiss', request };

function fixture() {
  const channels: RoomChannel[] = [];
  const prompts: BackendArgs<'nearby_confirm'>[] = [];
  const searches: BackendArgs<'nearby_browse'>[] = [];
  const stopped: string[] = [];
  const pending = Promise.withResolvers<void>();
  const call = fakeBackend({
    nearby_browse: args => { searches.push(args); return pending.promise; },
    nearby_stop: ({ session }) => { stopped.push(session); },
    nearby_confirm: args => { prompts.push(args); }
  });
  const session = new NearbySession(call, () => openChannel(channels));
  return { session, prompts, searches, stopped, pending };
}

test('discovery ignores duplicated and malformed entries', async () => {
  const { session, searches } = fixture();
  void session.browse();
  const malformed = [{ ...tv, name: '\u202eHost' }, { ...tv, id: 'http://example.test' }, { ...tv, platform: 'fridge' }];
  searches[0].onEvent.onmessage({ type: 'devices', devices: [null, {}, ...malformed, tv, tv] });
  assert.deepEqual(session.devices, [tv]);
  await session.choose(phone.id, async () => assert.fail());
  searches[0].onEvent.onmessage({ type: 'devices', devices: [] });
  assert.deepEqual(session.devices, []);
  session.stop();
});

test('replacing a search cancels its own subscription and ignores old prompts', async () => {
  const { session, searches, stopped, pending } = fixture();
  const first = session.browse();
  const second = session.browse();
  assert.notEqual(searches[0].session, searches[1].session);
  searches[0].onEvent.onmessage(compare);
  assert.equal(session.prompt, null);
  searches[1].onEvent.onmessage({ type: 'devices', devices: [tv, phone] });
  assert.deepEqual(session.devices, [tv, phone]);
  session.stop();
  pending.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(stopped, searches.map(item => item.session));
  assert.equal(session.error, '');
});

test('a search that ended rejects stale selections and late results', async () => {
  const { session, searches, pending } = fixture();
  const running = session.browse();
  const event = { type: 'devices', devices: [phone] };
  searches[0].onEvent.onmessage(event);
  pending.reject(new Error('Offline'));
  await running;
  searches[0].onEvent.onmessage(event);
  await session.choose(phone.id, async () => assert.fail());
  assert.deepEqual(session.devices, []);
  assert.equal(session.error, 'Offline');
});

test('a visible code cannot be replaced or approved twice', async () => {
  const { session, prompts } = fixture();
  const channel = session.listen();
  channel.onmessage(compare);
  channel.onmessage({ ...compare, request: 's'.repeat(52), digits: '100000' });
  assert.equal(formattedCode(session.prompt!.digits), '003 512');
  await Promise.all([session.decide(true), session.decide(false)]);
  assert.deepEqual(prompts, [{ request, accept: true }]);
  channel.onmessage({ ...dismiss, request: 's'.repeat(52) });
  assert.ok(session.waiting);
  channel.onmessage(dismiss);
  assert.equal(session.prompt, null);
  assert.equal(session.waiting, false);
});

test('invalid prompt fields and stale confirmations have no effect', async () => {
  const { session, prompts } = fixture();
  const channel = session.listen();
  for (const digits of [null, '', '12 345', '1234567', 'xxxxxx']) channel.onmessage({ ...compare, digits });
  channel.onmessage({ ...compare, request: 'wrong' });
  channel.onmessage({ ...compare, name: '\n' });
  session.stop();
  channel.onmessage(compare);
  await session.decide(true);
  assert.deepEqual(prompts, []);
  assert.equal(session.prompt, null);
});

test('confirming leaves the code on screen until the connection finishes or the offer resumes', async () => {
  const { session } = fixture();
  const channel = session.listen();
  channel.onmessage(compare);
  await session.decide(true);
  channel.onmessage({ ...dismiss, matched: true });
  assert.ok(session.matched);
  assert.equal(session.prompt?.digits, compare.digits);
  channel.onmessage({ type: 'visible', name: phone.name });
  assert.equal(session.matched, false);
  assert.equal(session.prompt, null);
  assert.equal(session.name, phone.name);
});

test('only one current device can be dialled at once and stale failures stay hidden', async () => {
  const { session, searches } = fixture();
  void session.browse();
  searches[0].onEvent.onmessage({ type: 'devices', devices: [tv] });
  const calls: NearbyTarget[] = [];
  const dial = Promise.withResolvers<void>();
  const connect = (target: NearbyTarget) => { calls.push(target); return dial.promise; };
  const selected = session.choose(tv.id, connect);
  await session.choose(tv.id, connect);
  assert.deepEqual(calls, [{ session: searches[0].session, peer: tv.id }]);
  session.stop();
  dial.reject(new Error('Declined'));
  await selected;
  assert.equal(session.error, '');
});
