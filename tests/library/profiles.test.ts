import assert from 'node:assert/strict';
import test from 'node:test';
import { MAIN_PROFILE, MAX_PROFILES } from '$lib/library/profile-types';
import { PROFILE_COLORS } from '$lib/library/profiles.svelte';
import { T1, details, entry, scheduleShow } from './fixtures.ts';
import { LIBRARY_KEY, ProfileDevice } from './profile-fixture.ts';

const slugs = ({ library }: ProfileDevice) => library.entries.map(({ slug }) => slug);
const watch = (episode: string) => (library: ProfileDevice['library']) =>
  void library.setEpisodeWatched({ slug: 'show-a', anilistId: 1 }, episode, true);

function existingUser() {
  const device = new ProfileDevice();
  const saved = JSON.stringify([entry({ watchedEpisodes: ['01'] })]);
  device.storage.values.set(LIBRARY_KEY, saved);
  return { device: device.open(), saved };
}

test('an existing library becomes the main profile without being rewritten', () => {
  const { device, saved } = existingUser();
  const { profiles, library } = device;
  assert.equal(profiles.enabled, false);
  assert.deepEqual([profiles.active.id, profiles.active.name], [MAIN_PROFILE, 'Sem']);
  assert.deepEqual(library.entries[0].watchedEpisodes, ['01']);
  device.add('Alex');
  assert.equal(device.storage.values.get(LIBRARY_KEY), saved);
});

test('profiles keep separate libraries and the active one returns after a restart', () => {
  const { device, saved } = existingUser();
  const alex = device.add('Alex');
  device.profiles.select(alex);
  assert.deepEqual(device.library.entries, []);
  device.library.toggleShow(details('show-b', 2), scheduleShow('show-b', 2));
  assert.equal(device.storage.values.get(LIBRARY_KEY), saved);
  device.open();
  assert.equal(device.profiles.active.name, 'Alex');
  assert.deepEqual(slugs(device), ['show-b']);
});

test('turning profiles off returns to main and keeps the other libraries', () => {
  const { device } = existingUser();
  const alex = device.add('Alex');
  device.profiles.select(alex);
  device.library.toggleShow(details('show-b', 2), scheduleShow('show-b', 2));
  device.profiles.setEnabled(false);
  assert.deepEqual(slugs(device), ['show-a']);
  device.profiles.setEnabled(true);
  device.profiles.select(alex);
  assert.deepEqual(slugs(device), ['show-b']);
});

test('the last edits made while switching stay with the previous profile', () => {
  const { device } = existingUser();
  const alex = device.add('Alex');
  device.onSwitch = () => device.library.setResumePoint({ slug: 'show-a', anilistId: 1 }, '02', 90, 1_400);
  device.profiles.select(alex);
  assert.deepEqual(device.library.entries, []);
  device.onSwitch = () => undefined;
  device.profiles.select(MAIN_PROFILE);
  assert.equal(device.profiles.main[0].resumePoint?.position, 90);
});

test('an import that finishes after a switch is stopped', async () => {
  const { device } = existingUser();
  const alex = device.add('Alex');
  const backup = { slug: 'show-b', following: true, watchedEpisodes: [], addedAt: T1, updatedAt: T1 };
  const schedule = Promise.withResolvers<never>();
  const importing = device.library.importBackups([backup], {
    timezone: 'UTC', loadSchedule: () => schedule.promise, loadShow: async () => details('show-b', 2)
  });
  device.profiles.select(alex);
  schedule.reject(new Error('offline'));
  await assert.rejects(importing, /profile changed/);
  assert.deepEqual(device.library.entries, []);
  assert.equal(device.profiles.main.length, 1);
});

test('the main profile cannot be removed and the others are removed with their library', () => {
  const { device } = existingUser();
  const alex = device.add('Alex');
  device.profiles.select(alex);
  device.library.toggleShow(details('show-b', 2), scheduleShow('show-b', 2));
  device.profiles.remove(alex);
  assert.equal(device.profiles.active.id, MAIN_PROFILE);
  assert.equal(device.storage.values.has(LIBRARY_KEY + '.' + alex), false);
  assert.throws(() => device.profiles.remove(MAIN_PROFILE), /cannot be removed/);
  assert.equal(device.library.entries.length, 1);
});

test('names are checked, main renames the display name and every profile gets its own color', () => {
  const { device: { profiles, social } } = existingUser();
  profiles.rename(MAIN_PROFILE, '  Sem   B ');
  assert.equal(social.displayName, 'Sem B');
  assert.throws(() => profiles.create(' \n '), /Enter a name/);
  while (profiles.profiles.length < MAX_PROFILES) profiles.create('Viewer ' + profiles.profiles.length);
  assert.equal(new Set(profiles.profiles.map(({ color }) => color)).size, MAX_PROFILES);
  assert.throws(() => profiles.create('One more'), /up to 12/);
});

function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const part = parseInt(color.slice(start, start + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('white text is readable on every profile color', () => {
  for (const color of PROFILE_COLORS) assert.ok(1.05 / (luminance(color) + 0.05) >= 4.5, color);
});

test('a lost profile list and lost libraries are restored from the sync history', () => {
  const { device } = existingUser();
  const alex = device.add('Alex');
  device.profiles.applyShared(device.profiles.main, {
    enabled: true, list: [{ ...device.profiles.profiles[1], library: [entry()] }]
  });
  device.edit(alex, watch('02'));
  const { main, shared } = device.profiles;
  device.storage.clear();
  device.open().profiles.recover(main, shared);
  assert.deepEqual(device.library.entries[0].watchedEpisodes, ['01']);
  assert.equal(device.profiles.enabled, true);
  assert.deepEqual(device.profiles.shared, shared);
});
