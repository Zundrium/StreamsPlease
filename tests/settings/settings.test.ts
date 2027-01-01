import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  normalizeCatalogProviderOrder,
  normalizeMyAnimeListClientId,
  normalizeRoomDisplayName,
  normalizeTorrentProviders,
  orderedProviders,
  savedProviderOrder,
  saveSettings
} from '$lib/settings/preferences';
import { archiveProvider, indexProvider, provider } from '../support/torrent-providers.ts';
import { MemoryStorage } from '../support/memory-storage.ts';

function localSettings(t: TestContext, initial?: unknown) {
  const storage = new MemoryStorage();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: storage } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const seed = (value: unknown) => storage.setItem('streamsplease.settings.v1', JSON.stringify(value));
  if (initial !== undefined) seed(initial);
  return seed;
}

const legacyPreferences = { preferredQuality: '720', preferredSubtitleLanguage: 'nl' } as const;

test('catalog provider order normalizes legacy and malformed settings without losing existing preferences', () => {
  assert.deepEqual(normalizeCatalogProviderOrder(undefined), ['anilist', 'myanimelist', 'jikan', 'kitsu']);
  assert.deepEqual(
    normalizeCatalogProviderOrder(['kitsu', 'kitsu', 'unknown', 'anilist']),
    ['kitsu', 'anilist', 'myanimelist', 'jikan']
  );
});

test('legacy settings retain playback preferences and receive the default providers', (t) => {
  localSettings(t, legacyPreferences);
  assert.deepEqual(loadSettings(), {
    ...legacyPreferences,
    preferHdr: true,
    useAniSkip: true,
    catalogProviderOrder: DEFAULT_SETTINGS.catalogProviderOrder,
    torrentProviders: []
  });
});

test('saving quality retains the chosen provider order and opt-outs', (t) => {
  localSettings(t, legacyPreferences);
  saveSettings({ catalogProviderOrder: ['kitsu', 'anilist', 'myanimelist', 'jikan'] });
  assert.deepEqual(loadSettings(), {
    ...DEFAULT_SETTINGS,
    ...legacyPreferences,
    catalogProviderOrder: ['kitsu', 'anilist', 'myanimelist', 'jikan']
  });
  const torrentProviders = [{ id: 'index', enabled: true }, { id: 'archive', enabled: false }];
  saveSettings({ torrentProviders });
  saveSettings({ preferredQuality: '1080' });
  assert.equal(loadSettings().catalogProviderOrder[0], 'kitsu');
  assert.deepEqual(loadSettings().torrentProviders, torrentProviders);
});

test('automatic HDR is a device preference and survives unrelated settings changes', (t) => {
  const seed = localSettings(t, { preferHdr: 'false' });
  assert.equal(loadSettings().preferHdr, DEFAULT_SETTINGS.preferHdr);
  seed({ preferHdr: false, ...legacyPreferences });
  saveSettings({ preferredQuality: '1080' });
  assert.equal(loadSettings().preferHdr, false);
  saveSettings({ preferHdr: true });
  assert.equal(loadSettings().preferHdr, true);
});

test('AniSkip defaults to on for new and existing profiles, preserves opt-outs and rejects malformed values', (t) => {
  const seed = localSettings(t);
  assert.equal(loadSettings().useAniSkip, true);
  for (const useAniSkip of [null, 'true', 1, {}, false]) {
    seed({ useAniSkip });
    assert.equal(loadSettings().useAniSkip, false);
  }
  saveSettings({ useAniSkip: true });
  saveSettings({ preferredQuality: '720' });
  assert.equal(loadSettings().useAniSkip, true);
  saveSettings({ useAniSkip: false });
  saveSettings({ preferredSubtitleLanguage: 'nl' });
  assert.equal(loadSettings().useAniSkip, false);
  assert.equal(loadSettings().preferredQuality, '720');
});

test('stored torrent providers keep any valid ID once and drop malformed rows', () => {
  const valid = [{ id: 'index', enabled: false }, { id: 'old-source', enabled: true }];
  assert.deepEqual(normalizeTorrentProviders([
    'index', null, { id: 'index', enabled: 'true' }, valid[0], { id: 'index', enabled: true }, valid[1],
    { id: 'Bad ID', enabled: true }, { id: 'a'.repeat(33), enabled: true }, { id: '', enabled: true }
  ]), valid);
  assert.deepEqual(normalizeTorrentProviders(valid), valid);
  assert.deepEqual(normalizeTorrentProviders(null), []);
});

test('configured providers follow saved choices, ignore unknown IDs and append new ones with their default', () => {
  const saved = [{ id: 'index', enabled: false }, { id: 'old', enabled: true }, { id: 'archive', enabled: true }];
  const configured = [archiveProvider, provider('new', { enabled: false }), indexProvider];
  const ordered = orderedProviders(saved, configured);
  assert.deepEqual(ordered.map(({ id, enabled }) => [id, enabled]), [['index', false], ['archive', true], ['new', false]]);
  assert.deepEqual(orderedProviders(saved, []), []);
  assert.deepEqual(savedProviderOrder(saved, ordered.toReversed()), [
    { id: 'new', enabled: false }, { id: 'old', enabled: true }, { id: 'archive', enabled: true }, { id: 'index', enabled: false }
  ]);
  assert.deepEqual(savedProviderOrder(saved, []), saved);
});

test('the room display name is cleaned on save and dropped when empty or malformed', (t) => {
  assert.equal(normalizeRoomDisplayName('  Sem\u0007   V  '), 'Sem V');
  assert.equal(normalizeRoomDisplayName('x'.repeat(40)), 'x'.repeat(24));
  for (const value of ['', '   ', 7, null, undefined]) assert.equal(normalizeRoomDisplayName(value), undefined);

  localSettings(t, { roomDisplayName: ['Sem'] });
  assert.equal(loadSettings().roomDisplayName, undefined);
  saveSettings({ roomDisplayName: '  Sem  ' });
  assert.equal(loadSettings().roomDisplayName, 'Sem');
  saveSettings({ roomDisplayName: '' });
  assert.equal('roomDisplayName' in loadSettings(), false);
});

test('MyAnimeList client IDs retain only the supported public identifier format', (t) => {
  assert.equal(normalizeMyAnimeListClientId('  Client_ID-42  '), 'Client_ID-42');
  for (const value of ['', 'short', 'contains space', 'é1234567', 'a'.repeat(129)]) {
    assert.equal(normalizeMyAnimeListClientId(value), undefined);
  }

  localSettings(t, { myAnimeListClientId: ' invalid id ' });
  assert.equal(loadSettings().myAnimeListClientId, undefined);
  saveSettings({ myAnimeListClientId: '  Client_ID-42  ' });
  assert.equal(loadSettings().myAnimeListClientId, 'Client_ID-42');
});
