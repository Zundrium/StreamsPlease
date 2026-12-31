import assert from 'node:assert/strict';
import test from 'node:test';
import type { BackendCall } from '$lib/backend/command-contract';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import { profilePreferences } from '$lib/sync/profile';
import { ProviderPrompt } from '$lib/sync/provider-prompt.svelte';
import { ProviderConfigStore } from '$lib/torrent/provider-config.svelte';
import { VpnStore } from '$lib/vpn/store.svelte';
import type { VpnOffer, VpnStatus } from '$lib/vpn/types';
import type { ProviderConfig, ProviderOffer } from '$lib/torrent/types';
import { indexProvider, providerConfig } from '../support/torrent-providers.ts';
import { fakeBackend } from './fake-backend.ts';
import { FakeHome } from './profile-fakes.ts';

const device = { id: 'desktop', name: 'Desktop' };
const example: ProviderOffer = { name: 'Example', providers: 1 };
type Answer = ProviderOffer | null | Error;

function reply<T>(answers: (T | Error)[]): T {
  const answer = answers.length > 1 ? answers.shift()! : answers[0];
  if (answer instanceof Error) throw answer;
  return answer;
}

const noVpn: VpnStatus = { name: null, server: null, enabled: false, connection: 'off', error: null };
const vpnOffer: VpnOffer = { name: 'nl.conf', server: 'nl.example.com' };

async function loadedStore(call: BackendCall) {
  const store = new ProviderConfigStore(() => undefined, call, async () => () => undefined);
  await store.load();
  return store;
}

async function setupVpn(own: ProviderConfig | null, offers: (VpnOffer | null | Error)[], current = noVpn) {
  const calls: string[] = [];
  const log = <T>(name: string, value: T): T => { calls.push(name); return value; };
  const call = fakeBackend({
    provider_config: () => own,
    vpn_status: () => current,
    device_provider_offer: () => log('providers', example),
    device_provider_copy: () => log('copy providers', providerConfig([indexProvider])),
    device_vpn_offer: () => { calls.push('vpn'); return reply(offers); },
    device_vpn_copy: () => log('copy vpn', { ...noVpn, ...vpnOffer, enabled: true })
  });
  const vpn = new VpnStore(undefined, call);
  const store = await loadedStore(call);
  return { calls, vpn, prompt: new ProviderPrompt(store, vpn, call, async () => undefined) };
}

test('a new link offers the VPN with the providers and copies only the selection', async () => {
  const { calls, prompt, vpn } = await setupVpn(null, [vpnOffer]);
  await prompt.ask(device);
  assert.deepEqual([prompt.offer, prompt.vpnOffer], [example, vpnOffer]);
  prompt.useProviders = false;
  await prompt.copy();
  assert.deepEqual(calls, ['providers', 'vpn', 'copy vpn']);
  assert.equal(vpn.configured, true);
  prompt.dismiss();
  assert.equal(prompt.waiting, false);
});

test('a device with providers is still offered a VPN once it lacks one', async () => {
  const own = providerConfig([indexProvider]);
  const missing = await setupVpn(own, [new Error('Not reachable'), vpnOffer]);
  await missing.prompt.ask(device);
  assert.deepEqual(missing.calls, ['vpn', 'vpn']);
  assert.equal(missing.prompt.waiting, true);
  const present = await setupVpn(own, [vpnOffer], { ...noVpn, ...vpnOffer });
  await present.prompt.ask(device);
  assert.deepEqual(present.calls, []);
});

test('an older device without VPN support still shares its providers at once', async () => {
  const { calls, prompt } = await setupVpn(null, [new Error('Update StreamsPlease on Desktop first.')]);
  await prompt.ask(device);
  assert.deepEqual(calls, ['providers', 'vpn']);
  assert.deepEqual([prompt.offer, prompt.vpnOffer, prompt.waiting], [example, null, true]);
});

async function setup(offers: Answer[], own: ProviderConfig | null = null, copies: (ProviderConfig | Error)[] = [providerConfig([indexProvider])]) {
  const calls: string[] = [];
  const call = fakeBackend({
    provider_config: () => own,
    vpn_status: () => ({ ...noVpn, ...vpnOffer }),
    device_provider_offer: args => { calls.push('offer ' + args.device); return reply(offers); },
    device_provider_copy: args => { calls.push('copy ' + args.device); return reply(copies); }
  });
  const store = await loadedStore(call);
  return { calls, store, prompt: new ProviderPrompt(store, new VpnStore(undefined, call), call, async () => undefined) };
}

test('a new link asks for the offer and copies only after a choice', async () => {
  const { calls, prompt, store } = await setup([example]);
  await prompt.ask(device);
  assert.equal(prompt.waiting, true);
  assert.deepEqual(calls, ['offer desktop']);
  await prompt.copy();
  assert.deepEqual(calls, ['offer desktop', 'copy desktop']);
  assert.equal(prompt.phase, 'done');
  assert.equal(store.name, 'Example');
  prompt.dismiss();
  assert.equal(prompt.waiting, false);
});

test('a device with a configuration never asks', async () => {
  const { calls, prompt } = await setup([example], providerConfig([indexProvider]));
  await prompt.ask(device);
  assert.equal(prompt.waiting, false);
  assert.deepEqual(calls, []);
});

test('a brief interruption is retried and a longer one gives up quietly', async () => {
  const offline = new Error('Not reachable');
  const brief = await setup([offline, offline, example]);
  await brief.prompt.ask(device);
  assert.equal(brief.prompt.waiting, true);
  const lost = await setup([offline]);
  await lost.prompt.ask(device);
  assert.equal(lost.calls.length, 5);
  assert.equal(lost.prompt.waiting, false);
  assert.equal(lost.prompt.error, '');
});

test('a device without a configuration is asked once', async () => {
  const { calls, prompt } = await setup([null]);
  await prompt.ask(device);
  assert.equal(calls.length, 1);
  assert.equal(prompt.waiting, false);
});

test('a failed copy can be tried again and Not now ends the question', async () => {
  const failed = new Error('Unavailable');
  const { prompt, store } = await setup([example], null, [failed, failed, providerConfig([indexProvider])]);
  await prompt.ask(device);
  await prompt.copy();
  assert.deepEqual([prompt.phase, prompt.error, prompt.waiting], ['failed', 'Unavailable', true]);
  await prompt.copy();
  assert.equal(store.config, null);
  prompt.dismiss();
  assert.deepEqual([prompt.phase, prompt.error, prompt.waiting], ['ask', '', false]);
});

async function linkBoth(linked: string[]) {
  const home = new FakeHome();
  const data = { library: [], ratings: [], preferences: profilePreferences(DEFAULT_SETTINGS, true) };
  const desktop = home.device('desktop', data, ({ id }) => linked.push('desktop has ' + id));
  const phone = home.device('phone', data, ({ id }) => linked.push('phone has ' + id));
  await Promise.all([desktop.sync.start(), phone.sync.start()]);
  await desktop.sync.pair();
  await phone.sync.join('code');
  await Promise.all([desktop.sync.sync(), phone.sync.sync()]);
  return { desktop, phone };
}

test('both sides report one new link and a restart reports none', async () => {
  const linked: string[] = [];
  const { desktop, phone } = await linkBoth(linked);
  assert.deepEqual(linked.sort(), ['desktop has phone', 'phone has desktop']);
  const restarted = phone.session();
  await restarted.start();
  assert.equal(linked.length, 2);
  for (const sync of [desktop.sync, phone.sync, restarted]) sync.dispose();
});
