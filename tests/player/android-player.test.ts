import assert from 'node:assert/strict';
import test from 'node:test';
import { androidPlayer } from '$lib/player/android/player-adapter';
import { MpvClient, MpvCommands } from '$lib/player/mpv/client';
import { mpvInitialOptions, OBSERVED_PROPERTIES } from '$lib/player/mpv/options';
import type { MobileAction } from '$lib/player/android/actions';

const prefix = 'http://127.0.0.1:14222/torrents/1/stream/2';
const url = prefix + '/Episode%201.mkv';

test('only a requested HDR session selects direct Android video output', async () => {
  const calls: MobileAction[] = [];
  let direct = true;
  const { api } = androidPlayer(async action => calls.push(action), () => direct);
  await api.init({ initialOptions: mpvInitialOptions('ja') });
  await api.destroy('main');
  direct = false;
  await api.init({ initialOptions: mpvInitialOptions('en') });
  assert.deepEqual(calls, [
    { type: 'init', language: 'ja,en', hdr: true }, { type: 'destroy' }, { type: 'init', language: 'en' }
  ]);
});

function mobileBridge(calls: MobileAction[]) {
  const bridge = androidPlayer(async action => {
    calls.push(action);
    if (action.type === 'path') return url;
    if (action.type === 'position') return 42.5;
    if (action.type === 'buffering') return false;
    if (action.type === 'load') queueMicrotask(() => bridge.receive({ event: 'file-loaded' }));
  });
  return bridge;
}

function setup() {
  const calls: MobileAction[] = [];
  const events: string[] = [];
  const changes: unknown[] = [];
  const bridge = mobileBridge(calls);
  const client = new MpvClient(bridge.api, {
    windowLabel: 'main', observedProperties: OBSERVED_PROPERTIES, enabled: () => true,
    initialOptions: () => mpvInitialOptions('nl'), initialMargins: () => ({ top: 0.1, bottom: 0.2 }),
    onProperty: ({ name, data }) => changes.push([name, data]),
    onEvent: ({ event }) => events.push(event), loadTimeoutMs: 2000
  });
  return { ...bridge, client, calls, events, changes };
}

test('Android restores paused media and resumes from a specific position', async () => {
  const { client, calls, events } = setup();
  await client.loadAndWait(url, prefix);
  assert.deepEqual(events, ['file-loaded']);
  await client.commands.loadFile(url, 'start=42');
  assert.deepEqual(calls, [
    { type: 'init', language: 'nl,en' }, { type: 'viewport', top: 0.1, bottom: 0.2, left: 0, right: 0 },
    { type: 'load', url, start: 0 }, { type: 'path' }, { type: 'load', url, start: 42 }
  ]);
  await client.destroy();
});

test('Android translates playback controls and track choices into typed actions', async () => {
  const { client: { commands: player }, calls } = setup();
  await player.setFlag('pause', false);
  await player.setFlag('mute', true);
  await player.setNumber('volume', 72);
  await player.setNumber('speed', 1.25);
  await player.setSubtitleLanguages('ja,en');
  await player.selectTrack('aid', 3);
  await player.selectTrack('sid', 'no');
  assert.deepEqual(calls, [
    { type: 'pause', value: false }, { type: 'mute', value: true }, { type: 'volume', value: 72 },
    { type: 'speed', value: 1.25 }, { type: 'language', value: 'ja,en' },
    { type: 'audio', value: '3' }, { type: 'subtitles', value: 'no' }
  ]);
});

test('Android seeks in seconds, reports buffering and closes cleanly', async () => {
  const { client, calls } = setup();
  await client.commands.seek(42.5);
  assert.equal(await client.commands.readPausedForCache(), false);
  assert.equal(await client.commands.readTimePosition(), 42.5);
  await client.commands.stop();
  await client.destroy();
  assert.deepEqual(calls, [
    { type: 'seek', seconds: 42.5 }, { type: 'buffering' }, { type: 'position' },
    { type: 'stop' }, { type: 'destroy' }
  ]);
});

test('the mobile event bridge filters invalid properties and unsupported events', async () => {
  const { client, receive, events, changes } = setup();
  await client.ensure();
  for (const invalid of [null, 42, [], {}, { event: 'shutdown' }]) receive(invalid);
  for (const [name, data] of [
    ['pause', 1], ['pause', null], ['chapter-list', 'untrusted'], ['time-pos', NaN],
    ['volume', Infinity], ['media-title', {}], ['unobserved', 1]
  ]) receive({ event: 'property-change', name, data });
  assert.deepEqual(changes, []);
  assert.deepEqual(events, []);
  await client.destroy();
});

test('the mobile bridge delivers chapter and track observations until destroy', async () => {
  const { client, receive, changes } = setup();
  await client.ensure();
  const property = (name: string, data: unknown) => receive({ event: 'property-change', name, data });
  const tracks = [{ type: 'audio', id: 2, selected: true }];
  const chapters = [{ title: 'OP', time: 23 }];
  property('track-list', tracks);
  property('chapter-list', chapters);
  property('time-pos', null);
  property('pause', true);
  await client.destroy();
  property('time-pos', 20);
  assert.deepEqual(changes, [['track-list', tracks], ['chapter-list', chapters], ['time-pos', null], ['pause', true]]);
});

test('the mobile bridge detaches playback events on destroy', async () => {
  const { client, receive, events } = setup();
  await client.ensure();
  receive({ event: 'start-file' });
  receive({ event: 'video-reconfig' });
  receive({ event: 'playback-restart' });
  receive({ event: 'end-file', reason: 'error' });
  await client.destroy();
  receive({ event: 'file-loaded' });
  assert.deepEqual(events, ['start-file', 'video-reconfig', 'playback-restart', 'end-file']);
});

test('invalid mobile status responses never establish that playback is ready', async () => {
  const { api } = androidPlayer(async ({ type }) => type === 'position' ? Infinity : {});
  const commands = new MpvCommands(api, 'main');
  assert.equal(await commands.readPath(), null);
  assert.equal(await commands.readTimePosition(), null);
  assert.equal(await commands.readPausedForCache(), true);
});

test('mobile playback rejects unsupported options instead of allowing an arbitrary mpv command', async () => {
  const { client, calls } = setup();
  await assert.rejects(client.commands.loadFile(url, 'start=10,aid=auto'), /Unsupported/);
  assert.deepEqual(calls, []);
});
