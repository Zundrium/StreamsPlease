import assert from 'node:assert/strict';
import test from 'node:test';
import { restoreEpisode, type EpisodeSnapshot, type RestoreEpisodeDeps } from '$lib/player/streaming/restore-episode';

const snapshot: EpisodeSnapshot = {
  torrent: {
    id: 8, fileId: 0,
    details: { info_hash: 'test', output_folder: '' },
    video: { name: 'episode 02.mkv', components: [], length: 1, included: true }
  },
  playback: { time: 23, duration: 120, paused: true, speed: 1.25, volume: 39, muted: true },
  tracks: [{ id: 4, type: 'audio', selected: true }, { id: 8, type: 'sub', selected: true }]
};

const stream = 'http://127.0.0.1:19/torrents/8/stream/0';

function driver(calls: string[], replaceAfter?: string): RestoreEpisodeDeps {
  return {
    current: () => replaceAfter && calls.includes(replaceAfter) ? { ...snapshot.torrent } : snapshot.torrent,
    streamUrl: async () => { calls.push('url'); return stream; },
    loadAndWait: async (url, expected) => void calls.push(`load ${url} at ${expected}`),
    commit: () => void calls.push('commit'),
    run: operation => operation({
      seek: async time => void calls.push(`seek ${time}`),
      setNumber: async (name, value) => void calls.push(`${name} ${value}`),
      setFlag: async (name, value) => void calls.push(`${name} ${value}`),
      selectTrack: async (name, value) => void calls.push(`${name} ${value}`)
    })
  };
}

const restored = [
  'url', `load ${stream}/episode%2002.mkv at ${stream}`, 'commit',
  'seek 23', 'speed 1.25', 'volume 39', 'mute true', 'aid 4', 'sid 8', 'pause true'
];

test('closing a trailer reloads the original episode paused with its controls restored', async () => {
  const calls: string[] = [];
  await restoreEpisode(snapshot, true, driver(calls));
  assert.deepEqual(calls, restored);
});

test('missing track selections restore automatic audio and disabled subtitles without seeking to zero', async () => {
  const calls: string[] = [];
  const original = { ...snapshot, tracks: [], playback: { ...snapshot.playback, time: 0 } };
  await restoreEpisode(original, true, driver(calls));
  assert.deepEqual(calls.slice(-3), ['aid auto', 'sid no', 'pause true']);
  assert.ok(!calls.includes('seek 0'));
});

test('a cancelled trailer leaves the loaded file in place', async () => {
  const calls: string[] = [];
  await restoreEpisode(snapshot, false, driver(calls));
  assert.deepEqual(calls, ['commit']);
});

test('no state is committed for an episode removed before a trailer closes', async () => {
  const calls: string[] = [];
  await restoreEpisode(snapshot, true, { ...driver(calls), current: () => null });
  assert.deepEqual(calls, []);
});

for (const [index, stage] of restored.slice(0, -1).entries()) {
  test(`reusing torrent and file IDs after ${stage} cannot restore stale playback`, async () => {
    const calls: string[] = [];
    await restoreEpisode(snapshot, true, driver(calls, stage));
    assert.deepEqual(calls, restored.slice(0, index + 1));
  });
}
