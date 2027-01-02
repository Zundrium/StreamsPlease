import assert from 'node:assert/strict';
import test from 'node:test';
import { flushSync } from 'svelte';
import { MAIN_PROFILE } from '$lib/library/profile-types';
import { settle } from '../room/room-fakes.ts';
import { entry } from '../library/fixtures.ts';
import { LIBRARY_KEY, ProfileDevice } from '../library/profile-fixture.ts';
import { SwitchFixture } from './switch-fixture.svelte.ts';

function watching() {
  const device = new ProfileDevice();
  device.storage.values.set(LIBRARY_KEY, JSON.stringify([entry()]));
  device.open();
  const alex = device.add('Alex');
  device.profiles.applyShared(device.profiles.main, {
    enabled: true, list: [{ ...device.profiles.profiles[1], library: [entry()] }]
  });
  const app = new SwitchFixture(device);
  app.play();
  return { device, alex, app };
}

test('switching saves unsaved progress for the old profile, stops playback and reopens the own room', async () => {
  const { device, alex, app } = watching();
  device.profiles.select(alex);
  app.engine.playback.time = app.engine.time = 320;
  flushSync();
  await settle(5);
  assert.equal(device.library.entries[0].resumePoint, undefined);
  assert.equal(app.episodes.playing, null);
  assert.deepEqual(app.calls, ['stop', 'leave', 'open']);
  device.profiles.select(MAIN_PROFILE);
  assert.equal(device.profiles.main[0].resumePoint?.position, 300);
  app.dispose();
});
