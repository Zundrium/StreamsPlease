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
const pc = { id: 'pc-' + 'c'.repeat(52), name: 'Windows PC · CCCC', platform: 'pc' };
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
  session.stop();
});

test('known devices keep their place when the list changes', () => {
  const { session, searches } = fixture();
  void session.browse();
  const list = (devices: unknown[]) => searches[0].onEvent.onmessage({ type: 'devices', devices });
  list([tv]);
  list([pc, phone, tv]);
  assert.deepEqual(session.devices, [tv, pc, phone]);
  list([pc, tv]);
  assert.deepEqual(session.devices, [tv, pc]);
  session.stop();
});

test('the search and the offer run together and stop together', () => {
  const { session, searches, stopped } = fixture();
  const offer = session.listen();
  void session.browse();
  offer.onmessage({ type: 'visible', name: pc.name });
  searches[0].onEvent.onmessage({ type: 'devices', devices: [tv] });
  assert.deepEqual([session.name, session.devices], [pc.name, [tv]]);
  session.stop();
  offer.onmessage(compare);
  searches[0].onEvent.onmessage(compare);
  assert.deepEqual([session.name, session.devices, session.prompt], ['', [], null]);
  assert.deepEqual(stopped, [searches[0].session]);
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
  assert.equal(session.unavailable, true);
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
  assert.match(session.message, /did not confirm/);
});

test('declining explains the end once and a new request clears it', async () => {
  const { session } = fixture();
  const channel = session.listen();
  channel.onmessage(compare);
  await session.decide(false);
  channel.onmessage(dismiss);
  assert.match(session.message, /was cancelled/);
  channel.onmessage(compare);
  assert.equal(session.message, '');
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
  assert.match(session.message, /connection ended/);
});

test('only one current device can be dialled at once and cancelling keeps one message', async () => {
  const { session, searches } = fixture();
  void session.browse();
  searches[0].onEvent.onmessage({ type: 'devices', devices: [tv] });
  const calls: NearbyTarget[] = [];
  const dial = Promise.withResolvers<void>();
  const choose = () => session.choose(tv.id, target => { calls.push(target); return dial.promise; });
  const selected = choose();
  await choose();
  assert.deepEqual(calls, [{ session: searches[0].session, peer: tv.id }]);
  session.cancel();
  dial.resolve();
  await selected;
  assert.match(session.message, /was cancelled/);
});
