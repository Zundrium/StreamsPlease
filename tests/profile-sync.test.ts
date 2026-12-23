import assert from 'node:assert/strict';
import test from 'node:test';
import type { BackendCall } from '../src/lib/backend/commands.ts';
import { DEFAULT_SETTINGS } from '../src/lib/settings.ts';
import type { LibraryEntry, ProfileLink } from '../src/lib/types.ts';
import { type SyncJournal } from '../src/lib/sync/journal.ts';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profilePreferences, serializeProfile,
  type ProfileData
} from '../src/lib/sync/profile.ts';
import { ProfileSync } from '../src/lib/sync/session.svelte.ts';

const id = '1'.repeat(32);
const phone = '2'.repeat(32);
const desktop = '3'.repeat(32);
const start = Date.UTC(2026, 8, 24);

function show(index: number, watchedEpisodes: string[] = [], time = start): LibraryEntry {
  return {
    anilistId: index, title: 'Show ' + index, slug: 'show-' + index,
    imageUrl: 'https://s4.anilist.co/file/cover.jpg',
    availableEpisodes: ['01', '02', '03'], episodeCount: 3, following: true, watchedEpisodes,
    addedAt: new Date(start).toISOString(), updatedAt: new Date(time).toISOString()
  };
}

function data(): ProfileData {
  return {
    library: [show(1, ['01'])],
    ratings: [{ anilistId: 7, malId: 38, title: 'Rated', score: 9 }],
    preferences: profilePreferences({ ...DEFAULT_SETTINGS, roomDisplayName: 'Viewer' }, true)
  };
}

test('the portable profile omits credentials, local state, untrusted art and unknown fields', () => {
  const local = data();
  local.preferences = profilePreferences({
    ...DEFAULT_SETTINGS, roomDisplayName: 'Viewer', shareActivity: true, startOnline: false,
    myAnimeListClientId: 'private-key', useAniSkip: true
  }, false);
  Object.assign(local.library[0], {
    magnet: 'magnet:?xt=private', path: 'file:///local', imageUrl: 'https://evil.invalid/x',
    bannerImageUrl: 'file:///unsafe', trailer: { site: 'youtube', id: 'a', thumbnail: 'http://localhost/private' }
  });
  const doc = captureProfile(undefined, local, id, phone, start);
  const source = serializeProfile(doc);
  assert.doesNotMatch(source, /private|magnet|evil|file:|shareActivity|startOnline|useAniSkip|localhost/);
  const restored = materializeProfile(parseProfile(source, id), []);
  assert.equal(restored.library[0].imageUrl, '');
  assert.equal(restored.preferences.roomDisplayName, 'Viewer');
  assert.equal(restored.preferences.prompt, false);
  assert.equal(restored.ratings[0].score, 9);
});

test('two devices can finish different episodes offline and undo a previously watched episode', () => {
  const initial = captureProfile(undefined, data(), id, desktop, start);
  const a = data();
  a.library = [show(1, ['01', '02'], start + 10), show(2)];
  const b = data();
  b.library = [show(1, ['03'], start + 20)];
  b.preferences.preferredQuality = '480';
  const one = captureProfile(initial, a, id, desktop, start + 10);
  const two = captureProfile(initial, b, id, phone, start + 20);
  const combined = mergeProfiles(one, two);
  assert.deepEqual(combined, mergeProfiles(two, one));
  assert.deepEqual(mergeProfiles(combined, one), combined);
  const result = materializeProfile(combined, []);
  assert.equal(result.library.length, 2);
  assert.deepEqual(result.library[0].watchedEpisodes, ['02', '03']);
  assert.equal(result.preferences.preferredQuality, '480');
});

test('removing a series and clearing a rating survive merging an older file', () => {
  const original = captureProfile(undefined, data(), id, phone, start);
  const clear = captureProfile(original, { ...data(), library: [], ratings: [] }, id, desktop, start + 1);
  const current = materializeProfile(mergeProfiles(clear, original), []);
  assert.deepEqual(current.library, []);
  assert.deepEqual(current.ratings, []);
  const restored = captureProfile(clear, data(), id, desktop, start + 2);
  assert.equal(materializeProfile(mergeProfiles(restored, clear), []).ratings.length, 1);
});

test('sync does not upload a metadata refresh or restore a resume point on a finished episode', () => {
  const local = data();
  const original = captureProfile(undefined, local, id, phone, start);
  local.library[0].title = 'Refreshed title';
  assert.deepEqual(captureProfile(original, local, id, phone, start + 1), original);
  const resumed = data();
  resumed.library[0] = {
    ...show(1, ['01'], start + 100),
    resumePoint: { episode: '02', position: 100, duration: 720, updatedAt: new Date(start + 100).toISOString() }
  };
  const viewed = data();
  viewed.library[0] = show(1, ['01', '02'], start + 50);
  const merged = mergeProfiles(
    captureProfile(original, resumed, id, desktop, start + 100),
    captureProfile(original, viewed, id, phone, start + 50)
  );
  assert.equal(materializeProfile(merged, []).library[0].resumePoint, undefined);
});

test('a provider-only series and a MAL rating acquire canonical IDs without losing newer edits', () => {
  const known = captureProfile(undefined, data(), id, desktop, start);
  const legacy = data();
  legacy.library[0] = { ...show(1, ['02'], start + 1), anilistId: undefined };
  legacy.ratings[0] = { title: 'Rated', score: 7, malId: 38 };
  const imported = captureProfile(undefined, legacy, id, phone, start + 1);
  const merged = mergeProfiles(known, imported);
  assert.deepEqual(merged, mergeProfiles(imported, known));
  const next = materializeProfile(parseProfile(serializeProfile(merged), id), []);
  assert.equal(next.library.length, 1);
  assert.equal(next.library[0].anilistId, 1);
  assert.deepEqual(next.library[0].watchedEpisodes, ['01', '02']);
  assert.equal(next.ratings.length, 1);
  assert.equal(next.ratings[0].anilistId, 7);
  assert.equal(next.ratings[0].score, 7);
  const removed = captureProfile(merged, { ...next, library: [], ratings: [] }, id, desktop, start + 3);
  const after = materializeProfile(mergeProfiles(removed, imported), []);
  assert.deepEqual(after.library, []);
  assert.deepEqual(after.ratings, []);
});

test('equal timestamps still preserve changes to follow state and playback position', () => {
  const local = data();
  const original = captureProfile(undefined, local, id, desktop, start);
  local.library[0].following = false;
  local.library[0].resumePoint = { episode: '02', position: 99, updatedAt: new Date(start).toISOString() };
  const next = captureProfile(original, local, id, phone, start);
  const existing = data().library;
  existing[0].title = 'Current catalog title';
  const merged = materializeProfile(mergeProfiles(next, original), existing);
  assert.equal(merged.library[0].title, 'Current catalog title');
  assert.equal(merged.library[0].following, false);
  assert.equal(merged.library[0].resumePoint?.position, 99);
});

test('unrelated canonical IDs sharing a provider slug are never combined', () => {
  const remote = data();
  remote.library[0].anilistId = 2;
  assert.throws(() => mergeProfiles(
    captureProfile(undefined, data(), id, phone, start),
    captureProfile(undefined, remote, id, desktop, start)
  ), /invalid/);
});

test('an unrelated, malformed, oversized or ambiguous profile cannot replace local data', () => {
  const doc = captureProfile(undefined, data(), id, desktop, start);
  assert.throws(() => parseProfile(serializeProfile(doc), phone));
  assert.throws(() => parseProfile('{', id));
  assert.throws(() => parseProfile(' '.repeat(8_000_001), id), /8 MB/);
  for (const edit of [
    { version: 5 }, { library: [{ ...doc.library[0], key: 'a2' }] },
    { library: [...doc.library, ...doc.library] }, { ratings: [{ ...doc.ratings[0], value: { score: 0 } }] },
    { preferences: [{ key: '__proto__', value: true }] }, { ratings: [{ ...doc.ratings[0], by: 'x' }] }
  ]) {
    assert.throws(() => parseProfile(JSON.stringify({ ...doc, ...edit }), id));
  }
});

function createDrive() {
  let contents = '';
  let revision = 0;
  let offline = false;
  let failedWrite = false;
  let reads = 0;
  let writes = 0;

  function device(initial: ProfileData) {
    let link: ProfileLink | null = null;
    const saved = new Map<string, string>();
    const journal: SyncJournal = {
      read: async (id) => saved.get(id),
      save: async (id, value) => { saved.set(id, value); },
      remove: async (id) => { saved.delete(id); }
    };
    const call = (async (command: string, args?: { initial?: string; expected?: string; contents?: string }) => {
      switch (command) {
        case 'profile_status': return link;
        case 'profile_select': {
          if (args?.initial) contents = args.initial;
          link = { id: JSON.parse(contents).id, name: 'profile.json' };
          return link;
        }
        case 'profile_disconnect': link = null; return;
        case 'profile_read': {
          if (offline) throw new Error('Offline');
          reads++;
          return { contents, revision: String(revision) };
        }
        case 'profile_write': {
          if (failedWrite) { failedWrite = false; revision++; return false; }
          if (String(revision) !== args?.expected) return false;
          contents = args.contents!;
          writes++;
          revision++;
          return true;
        }
        default: throw new Error('Unexpected ' + command);
      }
    }) as BackendCall;
    const state = { current: initial };
    function session() {
      return new ProfileSync({ call, journal, snapshot: () => state.current, apply: (data) => { state.current = data; } });
    }
    return { state, session, saved };
  }
  return {
    device, setOffline: (value: boolean) => { offline = value; }, conflict: () => { failedWrite = true; },
    setSource: (source: string) => { contents = source; }, reads: () => reads, writes: () => writes
  };
}

test('creating a profile and checking for changes do not rewrite the new file', async () => {
  const drive = createDrive();
  const local = data();
  local.library.push(show(8, ['03', '01']), show(3));
  local.ratings.push({ anilistId: 1, title: 'Show 1', score: 7 });
  const sync = drive.device(local).session();
  await sync.start();
  await sync.connect(true);
  assert.equal(sync.error, '');
  await sync.sync();
  assert.equal(drive.writes(), 0);
  sync.dispose();
});

test('a damaged journal prevents changes to either profile and can be removed by unlinking', async () => {
  const drive = createDrive();
  const device = drive.device(data());
  const initial = device.session();
  await initial.start();
  await initial.connect(true);
  const linkedId = initial.link!.id;
  const reads = drive.reads();
  const writes = drive.writes();
  const before = device.state.current;
  initial.dispose();
  device.saved.set(linkedId, '{');
  const reopened = device.session();
  await reopened.start();
  assert.equal(reopened.ready, true);
  assert.match(reopened.error, /invalid/);
  await reopened.sync();
  assert.match(reopened.error, /invalid/);
  assert.equal(drive.reads(), reads);
  assert.equal(drive.writes(), writes);
  assert.equal(device.state.current, before);
  await reopened.disconnect();
  assert.equal(reopened.error, '');
  assert.equal(reopened.link, null);
  assert.equal(device.saved.size, 0);
  await reopened.connect(false);
  assert.deepEqual(reopened.link, initial.link);
  assert.equal(reopened.error, '');
  reopened.dispose();
});

test('two sessions merge, retry conflicts, recover offline edits after restart and stop on disconnect', async () => {
  const drive = createDrive();
  const first = drive.device(data());
  const second = drive.device({ ...data(), library: [show(8)], ratings: [] });
  const a = first.session();
  let b = second.session();
  await Promise.all([a.start(), b.start()]);
  a.changed();
  await a.sync();
  assert.equal(drive.reads(), 0);
  await a.connect(true);
  await b.connect(false);
  assert.equal(b.error, '');
  assert.equal(second.state.current.library.length, 2);
  await a.sync();
  assert.equal(first.state.current.library.length, 2);
  drive.setOffline(true);
  second.state.current.library[0] = show(1, ['01', '02'], start + 1);
  second.state.current.ratings = [];
  await b.sync();
  assert.match(b.error, /Offline/);
  b.dispose();
  drive.setOffline(false);
  first.state.current.preferences.prompt = false;
  await a.sync();
  drive.conflict();
  b = second.session();
  await b.start();
  assert.equal(b.error, '');
  assert.equal(second.state.current.preferences.prompt, false);
  await a.sync();
  assert.deepEqual(first.state.current.library[0].watchedEpisodes, ['01', '02']);
  assert.deepEqual(first.state.current.ratings, []);
  const writes = drive.writes();
  await a.sync();
  await b.sync();
  assert.equal(drive.writes(), writes);
  await b.disconnect();
  assert.equal(second.saved.size, 0);
  const reads = drive.reads();
  second.state.current.library = [];
  b.changed();
  await b.sync();
  assert.equal(drive.reads(), reads);
  drive.setSource('broken');
  const before = first.state.current;
  await a.sync();
  assert.match(a.error, /invalid/);
  assert.equal(first.state.current, before);
  assert.equal(drive.writes(), writes);
  a.dispose();
  b.dispose();
});
