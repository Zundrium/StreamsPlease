import assert from 'node:assert/strict';
import test from 'node:test';
import { previewInvite } from '$lib/backend/preview/social';
import { setup, status, self, alice, showAliceRoster, aliceId, type Session } from './social-fakes.ts';

test('adding a first friend from the guest roster opens a room after leaving', async (t) => {
  const session = await setup(t, { friends: [] });
  const { room, together, reply } = session;
  await together.join(previewInvite(alice));
  showAliceRoster(session);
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

async function denyStaleTicket({ social, together, room, reply, joins }: Session, old: string) {
  social.presence = { [aliceId]: { watching: null, rejoin: old } };
  const denied = together.joinFriend(alice);
  reply(alice);
  await denied;
  assert.equal(joins.length, 0);
  assert.equal(room.idleHost, true);
}

test('direct join looks up a fresh ticket before replacing an open room', async (t) => {
  const session = await setup(t);
  const { room, together, joins, reply } = session;
  const old = previewInvite(alice);
  const fresh = old.split('#')[0] + '#' + 'u'.repeat(52);
  await denyStaleTicket(session, old);
  const allowed = together.joinFriend(alice);
  reply(alice, { ...status(alice), rejoin: fresh });
  await allowed;
  assert.deepEqual(joins, [fresh]);
  assert.equal(room.role, 'guest');
});

async function cancelSelection({ room, together, reply }: Session) {
  together.panel = 'friends';
  let selected = true;
  const cancelled = together.joinFriend(alice, () => selected);
  selected = false;
  reply(alice, { ...status(alice), rejoin: previewInvite(alice) });
  await cancelled;
  assert.equal(room.idleHost, true);
  assert.equal(together.opening, false);
}

async function closeDuringLookup({ room, together, reply }: Session) {
  const closed = together.joinFriend(alice);
  together.close();
  reply(alice, { ...status(alice), rejoin: previewInvite(alice) });
  await closed;
  assert.equal(room.idleHost, true);
}

test('a late join lookup cannot switch rooms after cancelling, closing the panel or going offline', async (t) => {
  const session = await setup(t);
  const { room, together, joins, reply } = session;
  await cancelSelection(session);
  await closeDuringLookup(session);
  const offline = together.joinFriend(alice);
  await together.leave();
  reply(alice, { ...status(alice), rejoin: previewInvite(alice) });
  await offline;
  assert.equal(room.role, 'solo');
  assert.equal(joins.length, 0);
});
