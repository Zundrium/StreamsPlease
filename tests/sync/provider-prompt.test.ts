import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS } from '$lib/settings/preferences';
import { profilePreferences } from '$lib/sync/profile';
import { ProviderPrompt } from '$lib/sync/provider-prompt.svelte';
import { ProviderConfigStore } from '$lib/torrent/provider-config.svelte';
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

async function setup(offers: Answer[], own: ProviderConfig | null = null, copies: (ProviderConfig | Error)[] = [providerConfig([indexProvider])]) {
  const calls: string[] = [];
  const call = fakeBackend({
    provider_config: () => own,
    device_provider_offer: args => { calls.push('offer ' + args.device); return reply(offers); },
    device_provider_copy: args => { calls.push('copy ' + args.device); return reply(copies); }
  });
  const store = new ProviderConfigStore(() => undefined, call, async () => () => undefined);
  await store.load();
  return { calls, store, prompt: new ProviderPrompt(store, call, async () => undefined) };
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
