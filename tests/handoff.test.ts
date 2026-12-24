import assert from 'node:assert/strict';
import test from 'node:test';
import type { BackendCall } from '../src/lib/backend/commands.ts';
import { DeviceHandoff, HANDOFF_HEARTBEAT_MS, HANDOFF_SILENCE_MS, parseDevicePlayback } from '../src/lib/sync/handoff.svelte.ts';
import type { DevicePlayback } from '../src/lib/types.ts';
import { media, settle } from './room-fakes.ts';

const phone = { id: 'phone', name: 'Phone' };

function playing(patch: Partial<DevicePlayback> = {}): DevicePlayback {
  return { media: media('03'), playing: true, position: 100, duration: 1_400, speed: 1, ...patch };
}

function setup() {
  const sent: Array<DevicePlayback | null> = [];
  const pauses: string[] = [];
  const errors: string[] = [];
  const state = { now: 1_000_000, offline: false, answer: null as unknown, gate: Promise.resolve(), paused: 0 };
  const call = (async (command: string, args: { device: string; playback: DevicePlayback | null }) => {
    if (command === 'device_playing') sent.push(args.playback);
    else pauses.push(args.device);
    await state.gate;
    if (state.offline) throw new Error('Not reachable');
    return command === 'device_playing' ? state.answer : undefined;
  }) as BackendCall;
  const handoff = new DeviceHandoff({
    call, now: () => state.now, onPause: () => { state.paused += 1; }, onError: (message) => errors.push(message)
  });
  const hear = (playback: unknown) => handoff.handleEvent({ type: 'playing', device: 'phone', playback });
  const position = () => handoff.offer?.position;
  return { handoff, state, sent, pauses, errors, hear, position };
}

test('a device that connects learns what the other one plays and the position moves on', async () => {
  const { handoff, state, sent } = setup();
  state.answer = playing({ speed: 1.5 });
  handoff.connect([phone]);
  await settle();
  assert.deepEqual(sent, [null]);
  state.now += 10_000;
  handoff.tick();
  assert.deepEqual(handoff.offer, { device: phone, media: media('03'), playing: true, position: 115, duration: 1_400 });

  state.now += HANDOFF_SILENCE_MS;
  handoff.tick();
  assert.equal(handoff.offer?.playing, false);
  assert.equal(handoff.offer?.position, 100);
  handoff.connect([]);
  assert.equal(handoff.offer, null);
});

test('continuing here pauses the other device and hides its paused episode', async () => {
  const { handoff, state, pauses, errors, hear, position } = setup();
  handoff.connect([phone]);
  await settle();
  hear(playing());
  assert.equal(handoff.take()?.position, 100);
  assert.deepEqual(pauses, ['phone']);
  hear(playing({ position: 101 }));
  hear(playing({ playing: false, position: 102 }));
  assert.equal(position(), undefined);

  handoff.update(playing({ media: media('04') }));
  hear(playing({ playing: false, position: 102 }));
  assert.equal(position(), undefined);
  hear(playing({ position: 300 }));
  hear(playing({ playing: false, position: 310 }));
  assert.equal(position(), 310);

  hear(playing());
  state.offline = true;
  handoff.take();
  await settle();
  assert.match(errors[0], /Phone could not be paused/);
});

test('a dismissed offer stays away until the device starts again or plays something else', async () => {
  const { handoff, hear, position } = setup();
  handoff.connect([phone]);
  await settle();
  hear(playing());
  handoff.dismiss('phone');
  hear(playing({ position: 115 }));
  assert.equal(position(), undefined);
  hear(playing({ position: 5, media: media('04') }));
  assert.equal(position(), 5);

  hear(playing({ playing: false, position: 20 }));
  handoff.update(playing({ position: 20 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 20 }));
  assert.equal(position(), undefined);
  hear(null);
  assert.equal(position(), undefined);
});

test('a finished episode is not offered, and a newer paused position replaces a hidden one', async () => {
  const { handoff, hear, position } = setup();
  handoff.connect([phone]);
  await settle();
  hear(playing({ playing: false, position: 1_400 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 200 }));
  handoff.dismiss('phone');
  hear(playing({ playing: false, position: 200 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 900 }));
  assert.equal(position(), 900);
});

test('a silent device that last reported playing is still paused', async () => {
  const { handoff, state, pauses, hear } = setup();
  handoff.connect([phone]);
  await settle();
  hear(playing());
  state.now += HANDOFF_SILENCE_MS;
  assert.equal(handoff.take()?.playing, false);
  assert.deepEqual(pauses, ['phone']);
});

test('only changes and heartbeats are sent, and an unreachable device waits for a change', async () => {
  const { handoff, state, sent } = setup();
  handoff.connect([phone]);
  await settle();
  const report = async (playback: DevicePlayback | null) => { handoff.update(playback); await settle(); };
  await report(playing());
  state.now += 5_000;
  await report(playing({ position: 105 }));
  assert.equal(sent.length, 2);
  await report(playing({ position: 400 }));
  assert.equal(sent.length, 3);
  state.offline = true;
  state.now += HANDOFF_HEARTBEAT_MS;
  await report(playing({ position: 415 }));
  assert.equal(sent.length, 4);
  state.now += HANDOFF_HEARTBEAT_MS;
  await report(playing({ position: 430 }));
  assert.equal(sent.length, 4);
  await report(playing({ position: 430, playing: false }));
  await report(null);
  await report(null);
  assert.deepEqual(sent.slice(4).map((playback) => playback?.playing), [false, undefined]);
});

test('messages to one device keep their order and skip to the latest state', async () => {
  const { handoff, state, sent } = setup();
  handoff.connect([phone]);
  await settle();
  let open = () => {};
  state.gate = new Promise((resolve) => { open = resolve; });
  handoff.update(playing());
  handoff.update(playing({ position: 500 }));
  handoff.update(playing({ position: 500, playing: false }));
  assert.equal(sent.length, 2);
  open();
  await settle();
  assert.equal(sent.length, 3);
  assert.equal(sent[2]?.playing, false);
});

test('unknown devices and invalid playback are ignored, and a pause request is passed on', async () => {
  const { handoff, state, hear } = setup();
  hear(playing());
  assert.equal(handoff.offer, null);
  handoff.connect([phone]);
  await settle();
  hear(playing({ position: -1 }));
  assert.equal(handoff.offer, null);
  handoff.handleEvent({ type: 'pause' });
  assert.equal(state.paused, 1);
  for (const patch of [{ speed: 9 }, { duration: Number.NaN }, { position: 90_000 }, { media: null }, { playing: 1 }]) {
    assert.equal(parseDevicePlayback({ ...playing(), ...patch }), null);
  }
});
