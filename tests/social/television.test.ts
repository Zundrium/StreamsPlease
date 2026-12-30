import assert from 'node:assert/strict';
import test from 'node:test';
import type { BackendCall } from '$lib/backend/command-contract';
import { TV_CODE } from '$lib/backend/preview/devices';
import { previewInvite } from '$lib/backend/preview/social';
import { alice, setup } from './social-fakes.ts';
import { fakeBackend } from '../sync/fake-backend.ts';

const target = { session: 'current', peer: 'tv-' + 'b'.repeat(52) };

test('a nearby TV receives a room through the selected request without starting a scan', async t => {
  const { room, social, together } = await setup(t, { startOnline: false });
  const call = fakeBackend({
    room_tv_nearby: args => {
      assert.deepEqual(args, { ...target, name: social.name });
      return null;
    }
  });
  await together.watchOnTv(call, target);
  assert.equal(room.role, 'host');
  assert.equal(room.remote, true);
  assert.equal(together.connectingTv, false);
});

test('a nearby refusal leaves local playback in place and the list can report that refusal', async t => {
  const { room, player, together } = await setup(t);
  const call = fakeBackend({ room_tv_nearby: () => { throw new Error('Declined'); } });
  await assert.rejects(together.watchOnTv(call, target), /Declined/);
  assert.equal(room.remote, false);
  assert.equal(together.connectingTv, false);
  assert.deepEqual(player.calls, []);
});

test('a late TV admission cannot take over a different room', async t => {
  const { room, together } = await setup(t);
  const accepted = Promise.withResolvers<string>();
  const call = fakeBackend({ room_tv_nearby: () => accepted.promise });
  const pairing = together.watchOnTv(call, target);
  await together.join(previewInvite(alice));
  accepted.resolve(previewInvite(alice));
  await pairing;
  assert.equal(room.role, 'guest');
  assert.equal(room.remote, false);
});

function scanner() {
  const scan = Promise.withResolvers<string | null>();
  const accepted = Promise.withResolvers<string>();
  const commands: string[] = [];
  const call = (async (command: string, args: unknown) => {
    commands.push(command);
    if (command === 'room_tv_send') return accepted.promise;
    assert.equal(command, 'device_scan');
    assert.deepEqual(args, { tv: true });
    return scan.promise;
  }) as BackendCall;
  return { scan, accepted, commands, call };
}

test('a guest changes to a remote only after admission to the TV', async t => {
  const { room, player, together } = await setup(t);
  const { scan, accepted, commands, call } = scanner();
  await together.join(previewInvite(alice));
  const pairing = together.watchOnTv(call);
  await together.watchOnTv(call);
  scan.resolve(TV_CODE);
  assert.equal(room.remote, false);
  accepted.resolve(previewInvite(alice));
  await pairing;
  assert.deepEqual(commands, ['device_scan', 'room_tv_send']);
  assert.equal(room.remote, true);
  assert.equal(player.calls.at(-1), 'stop');
  assert.equal(together.connectingTv, false);
});

test('a host can scan while alone and cancellation keeps the same room and player', async t => {
  const { room, player, together } = await setup(t);
  const { scan, commands, call } = scanner();
  const generation = room.generation;
  scan.resolve(null);
  await together.watchOnTv(call);
  assert.deepEqual(commands, ['device_scan']);
  assert.equal(room.role, 'host');
  assert.equal(room.generation, generation);
  assert.equal(room.remote, false);
  assert.deepEqual(player.calls, []);
});

test('a phone hosting a paused video hands it to its TV without resuming or replacing the room', async t => {
  const { room, together, emit } = await setup(t, { active: false });
  const { scan, accepted, call } = scanner();
  const invite = room.invite;
  const pairing = together.watchOnTv(call);
  scan.resolve(TV_CODE);
  emit({ type: 'peerJoined', id: 8, person: 0, name: 'TV' });
  accepted.resolve(invite);
  await pairing;
  assert.equal(room.role, 'host');
  assert.equal(room.invite, invite);
  assert.equal(room.remote, true);
  assert.equal(room.wantsPlay, false);
  assert.equal(room.position, 58);
});

test('an offline phone creates its own room to pair a TV without a computer', async t => {
  const { room, together } = await setup(t, { startOnline: false });
  const { scan, accepted, call } = scanner();
  assert.equal(room.role, 'solo');
  scan.resolve(TV_CODE);
  accepted.resolve(previewInvite(alice));
  await together.watchOnTv(call);
  assert.equal(room.role, 'host');
  assert.equal(room.remote, true);
  assert.equal(room.active, true);
});

test('leaving during the scan prevents a room pass being sent', async t => {
  const { together } = await setup(t);
  const { scan, commands, call } = scanner();
  await together.join(previewInvite(alice));
  const pairing = together.watchOnTv(call);
  await together.leave();
  scan.resolve(TV_CODE);
  await pairing;
  assert.deepEqual(commands, ['device_scan']);
});

test('a TV refusal keeps the phone connected as a viewer and shows the reason', async t => {
  const { social, player, room, together } = await setup(t);
  const { scan, accepted, call } = scanner();
  await together.join(previewInvite(alice));
  scan.resolve(TV_CODE);
  const pairing = together.watchOnTv(call);
  accepted.reject(new Error('The TV did not answer.'));
  await pairing;
  assert.equal(social.notice?.text, 'The TV did not answer.');
  assert.equal(room.role, 'guest');
  assert.equal(room.remote, false);
  assert.deepEqual(player.calls, []);
});
