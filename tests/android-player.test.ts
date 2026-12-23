import assert from 'node:assert/strict';
import test from 'node:test';
import { androidPlayer } from '../src/lib/player/android.ts';
import { MpvClient, MpvCommands } from '../src/lib/player/mpv-client.ts';
import { mpvInitialOptions, OBSERVED_PROPERTIES } from '../src/lib/player/mpv-config.ts';
import type { MobileAction } from '../src/lib/types.ts';

const prefix = 'http://127.0.0.1:14222/torrents/1/stream/2';
const url = prefix + '/Episode%201.mkv';

function setup() {
  const calls: MobileAction[] = [];
  const events: string[] = [];
  const changes: unknown[] = [];
  const bridge = androidPlayer(async (action) => {
    calls.push(action);
    if (action.type === 'path') return url;
    if (action.type === 'position') return 42.5;
    if (action.type === 'buffering') return false;
    if (action.type === 'load') queueMicrotask(() => bridge.receive({ event: 'file-loaded' }));
  });
  const client = new MpvClient(bridge.api, {
    windowLabel: 'main', observedProperties: OBSERVED_PROPERTIES, enabled: () => true,
    initialOptions: () => mpvInitialOptions('nl'), initialMargins: () => ({ top: 0.1, bottom: 0.2 }),
    onProperty: ({ name, data }) => changes.push([name, data]),
    onEvent: ({ event }) => events.push(event), loadTimeoutMs: 2000
  });
  return { ...bridge, client, calls, events, changes };
}

test('Android uses the shared mpv controls for restore, playback, track changes, seeking and cleanup', async () => {
  const { client, calls, events } = setup();
  await client.loadAndWait(url, prefix);
  assert.deepEqual(events, ['file-loaded']);
  const player = client.commands;
  await player.loadFile(url, 'start=42');
  await player.setFlag('pause', false);
  await player.setFlag('mute', true);
  await player.setNumber('volume', 72);
  await player.setNumber('speed', 1.25);
  await player.setSubtitleLanguages('ja,en');
  await player.selectTrack('aid', 3);
  await player.selectTrack('sid', 'no');
  await player.seek(42.5);
  assert.equal(await player.readPausedForCache(), false);
  assert.equal(await player.readTimePosition(), 42.5);
  await player.stop();
  await client.destroy();
  assert.deepEqual(calls, [
    { type: 'init', language: 'nl,en' }, { type: 'viewport', top: 0.1, bottom: 0.2, left: 0, right: 0 },
    { type: 'load', url, start: 0 }, { type: 'path' }, { type: 'load', url, start: 42 },
    { type: 'pause', value: false }, { type: 'mute', value: true }, { type: 'volume', value: 72 },
    { type: 'speed', value: 1.25 }, { type: 'language', value: 'ja,en' },
    { type: 'audio', value: '3' }, { type: 'subtitles', value: 'no' }, { type: 'seek', seconds: 42.5 },
    { type: 'buffering' }, { type: 'position' }, { type: 'stop' }, { type: 'destroy' }
  ]);
});

test('the mobile event bridge filters invalid properties, delivers chapter and track observations and detaches', async () => {
  const { client, receive, events, changes } = setup();
  await client.ensure();
  const property = (name: string, data: unknown) => receive({ event: 'property-change', name, data });
  for (const invalid of [null, 42, [], {}, { event: 'shutdown' }]) receive(invalid);
  property('pause', 1);
  property('pause', null);
  property('chapter-list', 'untrusted');
  property('time-pos', NaN);
  property('volume', Infinity);
  property('media-title', {});
  property('unobserved', 1);
  assert.deepEqual(changes, []);
  const tracks = [{ type: 'audio', id: 2, selected: true }];
  const chapters = [{ title: 'OP', time: 23 }];
  property('track-list', tracks);
  property('chapter-list', chapters);
  property('time-pos', null);
  property('pause', true);
  receive({ event: 'start-file' });
  receive({ event: 'video-reconfig' });
  receive({ event: 'playback-restart' });
  receive({ event: 'end-file', reason: 'error' });
  await client.destroy();
  property('time-pos', 20);
  receive({ event: 'file-loaded' });
  assert.deepEqual(changes, [['track-list', tracks], ['chapter-list', chapters], ['time-pos', null], ['pause', true]]);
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
