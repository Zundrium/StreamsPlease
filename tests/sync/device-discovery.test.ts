import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import type { BackendArgs, BackendCall } from '$lib/backend/command-contract';
import type { RoomChannel } from '$lib/room/protocol';
import { ProfileSync } from '$lib/sync/session.svelte';
import type { ProfileLink } from '$lib/sync/types';
import { fakeBackend } from './fake-backend.ts';

const peer = { id: 'pc-' + 'c'.repeat(52), name: 'Windows PC · CCCC', platform: 'pc' };
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

class Native {
  readonly log: string[] = [];
  offer?: RoomChannel;
  search?: BackendArgs<'nearby_browse'>;
  link: ProfileLink | null = null;
  renewFails = false;
  dial = Promise.withResolvers<ProfileLink>();
  private codes = 0;

  private pairing(name: string) {
    this.log.push(name);
    return { code: 'code-' + ++this.codes, modules: '1', expiresIn: 300 };
  }

  private renew() {
    if (this.renewFails) throw new Error('Expired');
    return this.pairing('renew');
  }

  readonly call: BackendCall = fakeBackend({
    profile_status: () => this.link,
    device_listen: () => undefined,
    device_group: () => null,
    device_pair: ({ onNearby }) => { this.offer = onNearby; return this.pairing('pair'); },
    device_pair_renew: () => this.renew(),
    device_pair_stop: () => { this.log.push('withdraw'); },
    nearby_browse: args => { this.search = args; this.log.push('search'); return new Promise<void>(() => undefined); },
    nearby_stop: () => { this.log.push('stop'); },
    device_nearby: () => this.dial.promise
  });
}

function profileSync({ call }: Native) {
  return new ProfileSync({
    call, channel: () => ({ onmessage: () => undefined }),
    journal: { read: async () => undefined, save: async () => undefined, remove: async () => undefined },
    snapshot: () => ({ library: [], ratings: [], preferences: {} }) as never, apply: () => undefined
  });
}

async function open() {
  const native = new Native();
  const sync = profileSync(native);
  await sync.start();
  await sync.discover();
  await flush();
  return { native, sync };
}

test('an open panel offers and searches at once, and closing it ends both', async () => {
  const { native, sync } = await open();
  await sync.discover();
  assert.deepEqual(native.log, ['pair', 'search']);
  await sync.stopPairing();
  assert.deepEqual(native.log, ['pair', 'search', 'stop', 'withdraw']);
  assert.equal(sync.pairing, null);
  await sync.discover();
  assert.deepEqual(native.log.slice(4), ['pair', 'search']);
  sync.dispose();
});

test('an offer is renewed before it expires without a new search or announcement', async t => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { native, sync } = await open();
  for (const code of ['code-2', 'code-3']) {
    mock.timers.tick(240_000);
    await flush();
    assert.equal(sync.pairing?.code, code);
  }
  assert.deepEqual(native.log, ['pair', 'search', 'renew', 'renew']);
  sync.dispose();
  mock.timers.tick(600_000);
  await flush();
  assert.equal(native.log.filter(name => name === 'renew').length, 2);
});

test('an offer that was already gone is replaced by a new one', async t => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { native, sync } = await open();
  native.renewFails = true;
  mock.timers.tick(240_000);
  for (let turn = 0; turn < 5; turn++) await flush();
  assert.deepEqual(native.log, ['pair', 'search', 'stop', 'withdraw', 'pair', 'search']);
  assert.equal(sync.nearby.message, '');
  sync.dispose();
});

async function choose() {
  const opened = await open();
  const { native, sync } = opened;
  native.search?.onEvent.onmessage({ type: 'devices', devices: [peer] });
  const chosen = sync.nearby.choose(peer.id, target => sync.joinNearby(target));
  await flush();
  return { ...opened, chosen };
}

test('two devices that choose each other both return to a live list with one message', async () => {
  const { native, sync, chosen } = await choose();
  assert.deepEqual(native.log, ['pair', 'search', 'withdraw']);
  assert.equal(sync.pairingOpen, true);
  native.dial.reject(new Error('That device did not answer.'));
  await chosen;
  assert.equal(sync.nearby.message, 'That device did not answer.');
  assert.equal(sync.error, '');
  assert.deepEqual(native.log.slice(3), ['stop', 'pair', 'search']);
  assert.equal(sync.pairingOpen, false);
  sync.dispose();
});

test('waiting for the other device does not hold up profile sync', async () => {
  const { native, sync, chosen } = await choose();
  await sync.sync();
  assert.equal(sync.busy, false);
  await sync.cancelPairing();
  native.dial.reject(new Error('Nearby pairing was cancelled.'));
  await chosen;
  assert.match(sync.nearby.message, /^Linking was cancelled/);
  assert.deepEqual(native.log.slice(-2), ['pair', 'search']);
  sync.dispose();
});

test('hiding the app during a request does not make the device visible again', async () => {
  const { native, sync, chosen } = await choose();
  await sync.stopPairing();
  native.dial.reject(new Error('Nearby pairing was cancelled.'));
  await chosen;
  assert.equal(native.log.at(-1), 'stop');
  assert.equal(sync.pairing, null);
  sync.dispose();
});

test('a linked profile file keeps the device invisible', async () => {
  const native = new Native();
  native.link = { id: 'p'.repeat(32), name: 'profile.json' };
  const sync = profileSync(native);
  await sync.start();
  await sync.discover();
  assert.deepEqual(native.log, []);
  sync.dispose();
});
