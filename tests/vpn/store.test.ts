import assert from 'node:assert/strict';
import test from 'node:test';
import { VpnStore } from '$lib/vpn/store.svelte';
import { emptyDraft, type VpnStatus } from '$lib/vpn/types';
import { fakeBackend } from '../sync/fake-backend.ts';

const none: VpnStatus = { name: null, server: null, enabled: false, connection: 'off', error: null };
const saved: VpnStatus = { ...none, name: 'nl.conf', server: 'nl.example.com', enabled: true };

test('a late status reply does not undo a newer change', async () => {
  let answer = (_: VpnStatus) => {};
  let late = true;
  const store = new VpnStore(undefined, fakeBackend({
    vpn_status: () => late ? new Promise<VpnStatus>(resolve => { answer = resolve; }) : saved,
    vpn_set: () => saved
  }));
  const loading = store.load();
  late = false;
  assert.equal(await store.set(emptyDraft()), true);
  answer(none);
  await loading;
  assert.equal(store.status, saved);
});

test('a cancelled picker and a rejected file keep the current VPN', async () => {
  const store = new VpnStore(undefined, fakeBackend({
    vpn_status: () => saved,
    vpn_choose: () => null,
    vpn_set: () => { throw new Error('Invalid'); }
  }));
  await store.load();
  assert.equal(await store.choose(), null);
  await assert.rejects(store.set(emptyDraft()), /Invalid/);
  assert.deepEqual([store.status, store.busy, store.configured], [saved, false, true]);
});

test('a damaged VPN is reported apart from a missing one', async () => {
  const load = async (status: VpnStatus) => {
    const store = new VpnStore(undefined, fakeBackend({ vpn_status: () => status }));
    await store.load();
    return store.damaged;
  };
  assert.equal(await load(none), false);
  assert.equal(await load({ ...none, connection: 'blocked', error: 'Damaged' }), true);
  assert.equal(await load({ ...saved, error: 'No answer' }), false);
});

test('playback reopens only after a successful switch', async () => {
  let switched = 0;
  const store: VpnStore = new VpnStore(() => { switched++; }, fakeBackend({
    vpn_status: () => ({ ...saved, connection: 'blocked', error: 'No session' }),
    vpn_enable: ({ enabled }) => {
      if (!enabled) throw new Error('No session');
      assert.equal(store.label, 'Switching…');
      return saved;
    }
  }));
  await store.enable(true);
  assert.equal(switched, 1);
  await assert.rejects(store.enable(false), /No session/);
  assert.deepEqual([switched, store.switching], [1, false]);
});
