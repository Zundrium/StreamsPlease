import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSettings, saveSettings } from '$lib/settings/preferences';
import { SocialSession } from '$lib/social/session.svelte';
import { fakeBackend } from '../sync/fake-backend.ts';
import { ProfileDevice } from '../library/profile-fixture.ts';

function namedDevice() {
  const device = new ProfileDevice().use();
  saveSettings({ roomDisplayName: 'Sem' });
  const social = new SocialSession({
    call: fakeBackend({}), channel: () => ({ onmessage: () => undefined }), alias: () => device.profiles.alias
  });
  Object.assign(device, { social });
  return { social, device: device.open() };
}

test('friends and rooms see the active profile while the synced display name stays', () => {
  const { social, device } = namedDevice();
  const alex = device.add('Alexandra of the living room');
  assert.equal(social.name, 'Sem');
  device.profiles.select(alex);
  assert.equal(social.name, 'Alexandra of the living');
  social.rename('Alex');
  assert.equal(device.profiles.active.name, 'Alex');
  assert.equal(loadSettings().roomDisplayName, 'Sem');
  device.profiles.setEnabled(false);
  assert.equal(social.name, 'Sem');
});
