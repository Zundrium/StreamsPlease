import assert from 'node:assert/strict';
import test from 'node:test';
import type { BackendArgs } from '$lib/backend/command-contract';
import { ANSWER_RETRY_MS, canJoinRoom, continueLabel, DEVICE_REFRESH_MS, DeviceHandoff, HANDOFF_HEARTBEAT_MS, HANDOFF_SILENCE_MS, JOIN_REQUEST_MS, parseDevicePlayback, parseDeviceProfile } from '$lib/sync/handoff.svelte';
import type { DevicePlayback, DeviceProfile } from '$lib/sync/types';
import { FakeTime, media, settle } from '../room/room-fakes.ts';
import { fakeBackend } from './fake-backend.ts';

const phone = { id: 'phone', name: 'Phone' };
const sem: DeviceProfile = { id: 'main', name: 'Sem' };
const anna: DeviceProfile = { id: 'a'.repeat(32), name: 'Anna' };

function playing(patch: Partial<DevicePlayback> = {}): DevicePlayback {
  return { media: media('03'), playing: true, position: 100, duration: 1_400, speed: 1, room: false, ...patch };
}

test('a named room can be joined manually without triggering an automatic join', () => {
  const idle = playing({ roomName: 'Sem · 2P9HJD', playing: false });
  assert.deepEqual(parseDevicePlayback(idle), idle);
  assert.ok(canJoinRoom(idle));
  assert.ok(canJoinRoom(playing({ room: true })));
  assert.equal(canJoinRoom(playing()), false);
  for (const roomName of [' name', 'A\nB', 'a'.repeat(25), '', 4]) {
    assert.equal(parseDevicePlayback({ ...idle, roomName }), null);
  }
});

class HandoffFixture {
  readonly sent: Array<DevicePlayback | null> = [];
  readonly sentAs: DeviceProfile[] = [];
  readonly pauses: string[] = [];
  readonly answers: BackendArgs<'device_answer'>[] = [];
  readonly joined: string[] = [];
  readonly time = new FakeTime();
  readonly errors: string[] = [];
  readonly failures: string[] = [];
  readonly reports: Array<boolean | null> = [];
  readonly state = {
    profile: sem, theirs: undefined as DeviceProfile | undefined, invited: 0, now: 1_000_000, offline: false, room: null as number | null,
    passFails: false, answerFails: 0, answer: null as DevicePlayback | null, gate: Promise.resolve(), paused: 0
  };

  private async reachable() {
    await this.state.gate;
    if (this.state.offline) throw new Error('Not reachable');
  }

  private readonly call = fakeBackend({
    device_playing: async ({ playback, profile }) => {
      this.sent.push(playback);
      this.sentAs.push(profile);
      await this.reachable();
      return { playback: this.state.answer, profile: this.state.theirs };
    },
    device_pause: async ({ device }) => {
      this.pauses.push(device);
      await this.reachable();
    },
    device_join: () => this.reachable(),
    device_answer: async (args) => {
      this.answers.push(args);
      await this.reachable();
      if (this.state.answerFails-- > 0) throw new Error('Not reachable');
    },
    room_pass: async ({ guest }) => {
      await this.reachable();
      if (this.state.passFails) throw new Error('No relay');
      return guest ? 'ticket for ' + guest : 'pass';
    }
  });

  readonly handoff = new DeviceHandoff({
    call: this.call,
    now: () => this.state.now,
    onPause: () => { this.state.paused += 1; },
    onError: (message) => this.errors.push(message),
    room: () => this.state.room,
    profile: () => this.state.profile,
    onInvite: () => { this.state.invited += 1; },
    onReport: (_device, playback) => this.reports.push(playback && playback.room),
    onJoin: (_device, invite) => this.joined.push(invite),
    onJoinFailed: (_device, failure) => this.failures.push(failure),
    setTimer: this.time.setTimer
  });

  readonly hearFrom = (device: string, playback: unknown, profile?: unknown) =>
    this.handoff.handleEvent({ type: 'playing', device, playback, profile });
  readonly hear = (playback: unknown, profile?: unknown) => this.hearFrom('phone', playback, profile);
  readonly position = () => this.handoff.offer?.position;

  readonly report = async (playback: DevicePlayback | null) => {
    this.handoff.update(playback);
    await settle();
  };

  readonly ask = async (device: string, profile?: unknown) => {
    this.handoff.handleEvent({ type: 'joinAsked', device, profile });
    await settle();
    return this.answers.splice(0);
  };

  readonly attempts = async (fails: number, meanwhile = () => {}) => {
    this.state.answerFails = fails;
    this.handoff.handleEvent({ type: 'joinAsked', device: 'phone' });
    await settle();
    meanwhile();
    await this.time.advance(ANSWER_RETRY_MS * 5);
    return this.answers.splice(0).length;
  };
}

async function connected(answer: DevicePlayback | null = null, devices = [phone]) {
  const fixture = new HandoffFixture();
  fixture.state.answer = answer;
  fixture.handoff.connect(devices);
  await settle();
  return fixture;
}

test('a linked device can be online without playback and becomes offline after a failed check', async () => {
  const { handoff, state, hear } = await connected();
  assert.deepEqual(handoff.presence(phone.id), { state: 'online', playback: null });
  assert.equal(handoff.onlineCount, 1);
  state.offline = true;
  handoff.refresh();
  await settle();
  assert.equal(handoff.presence(phone.id).state, 'offline');
  assert.equal(handoff.onlineCount, 0);
  hear(null);
  assert.equal(handoff.presence(phone.id).state, 'online');
});

test('presence expires independently of paused or dismissed playback and survives invalid reports', async () => {
  const paused = playing({ playing: false });
  const { handoff, state, hear } = await connected(paused);
  handoff.dismiss(phone.id);
  hear(playing({ position: -2 }));
  assert.equal(handoff.offer, null);
  assert.deepEqual(handoff.presence(phone.id), { state: 'online', playback: paused });
  state.now += DEVICE_REFRESH_MS + HANDOFF_HEARTBEAT_MS + 1;
  handoff.tick();
  assert.equal(handoff.onlineCount, 0);
  assert.deepEqual(handoff.presence(phone.id), { state: 'checking', playback: null });
  hear(playing());
  assert.equal(handoff.onlineCount, 1);
});

test('an incoming report takes precedence over an older failed check', async () => {
  const { handoff, state, hear } = await connected();
  const gate = Promise.withResolvers<void>();
  state.gate = gate.promise;
  state.offline = true;
  handoff.refresh();
  hear(playing());
  gate.resolve();
  await settle();
  assert.equal(handoff.onlineCount, 1);
  assert.deepEqual(handoff.presence(phone.id).playback, playing());
});

test('a late reply cannot put a removed device back online', async () => {
  const { handoff, state } = new HandoffFixture();
  const gate = Promise.withResolvers<void>();
  state.gate = gate.promise;
  handoff.connect([phone]);
  assert.equal(handoff.presence(phone.id).state, 'checking');
  handoff.connect([]);
  gate.resolve();
  await settle();
  assert.equal(handoff.onlineCount, 0);
  assert.equal(handoff.presence(phone.id).state, 'checking');
});

test('targeting a specific device continues its episode and leaves other players alone', async () => {
  const tablet = { id: 'tablet', name: 'Tablet' };
  const { handoff, hearFrom, pauses } = await connected(null, [phone, tablet]);
  hearFrom(phone.id, playing());
  hearFrom(tablet.id, playing({ media: media('04') }));
  assert.equal(handoff.onlineCount, 2);
  assert.equal(handoff.take('unknown'), null);
  assert.equal(handoff.take(tablet.id)?.media.episode, '04');
  assert.deepEqual(pauses, [tablet.id]);
  assert.equal(handoff.offer?.device.id, phone.id);
});

test('a device that connects learns what the other one plays and the position moves on', async () => {
  const { handoff, state, sent } = await connected(playing({ speed: 1.5 }));
  assert.deepEqual(sent, [null]);
  state.now += 10_000;
  handoff.tick();
  assert.deepEqual(handoff.offer, { device: phone, media: media('03'), playing: true, position: 115, duration: 1_400, room: false });

  state.now += HANDOFF_SILENCE_MS;
  handoff.tick();
  assert.equal(handoff.offer?.playing, false);
  assert.equal(handoff.offer?.position, 100);
  handoff.connect([]);
  assert.equal(handoff.offer, null);
});

function continueHere({ handoff, hear, pauses, position }: HandoffFixture) {
  hear(playing());
  assert.equal(handoff.take()?.position, 100);
  assert.deepEqual(pauses, ['phone']);
  hear(playing({ position: 101 }));
  hear(playing({ playing: false, position: 102 }));
  assert.equal(position(), undefined);
}

test('continuing here pauses the other device and hides its paused episode', async () => {
  const fixture = await connected();
  const { handoff, hear, position } = fixture;
  continueHere(fixture);
  handoff.update(playing({ media: media('04') }));
  hear(playing({ playing: false, position: 102 }));
  assert.equal(position(), undefined);
  hear(playing({ position: 300 }));
  hear(playing({ playing: false, position: 310 }));
  assert.equal(position(), 310);
});

test('continuing from an unreachable phone reports the pause failure', async () => {
  const { handoff, hear, state, errors } = await connected();
  hear(playing());
  state.offline = true;
  handoff.take();
  await settle();
  assert.match(errors[0], /Phone could not be paused/);
});

function dismissUntilNextEpisode({ handoff, hear, position }: HandoffFixture) {
  hear(playing());
  handoff.dismiss('phone');
  hear(playing({ position: 115 }));
  assert.equal(position(), undefined);
  hear(playing({ position: 5, media: media('04') }));
  assert.equal(position(), 5);
}

test('a dismissed offer stays away until the device starts again or plays something else', async () => {
  const fixture = await connected();
  const { handoff, hear, position } = fixture;
  dismissUntilNextEpisode(fixture);
  hear(playing({ playing: false, position: 20 }));
  handoff.update(playing({ position: 20 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 20 }));
  assert.equal(position(), undefined);
  hear(null);
  assert.equal(position(), undefined);
});

test('a finished episode is not offered, and a newer paused position replaces a hidden one', async () => {
  const { handoff, hear, position } = await connected();
  hear(playing({ playing: false, position: 1_400 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 1_300, room: true }));
  assert.equal(position(), 1_300);
  hear(playing({ playing: false, position: 200 }));
  handoff.dismiss('phone');
  hear(playing({ playing: false, position: 200 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 900 }));
  assert.equal(position(), 900);
});

test('a silent device that last reported playing is still paused', async () => {
  const { handoff, state, pauses, hear } = await connected();
  hear(playing());
  state.now += HANDOFF_SILENCE_MS;
  assert.equal(handoff.take()?.playing, false);
  assert.deepEqual(pauses, ['phone']);
});

async function reportSeek({ state, report, sent }: HandoffFixture) {
  await report(playing());
  state.now += 5_000;
  await report(playing({ position: 105 }));
  assert.equal(sent.length, 2);
  await report(playing({ position: 400 }));
  assert.equal(sent.length, 3);
}

async function checkHeartbeat({ state, report, sent }: HandoffFixture) {
  state.offline = true;
  state.now += HANDOFF_HEARTBEAT_MS;
  await report(playing({ position: 415 }));
  assert.equal(sent.length, 4);
  state.now += HANDOFF_HEARTBEAT_MS;
  await report(playing({ position: 430 }));
  assert.equal(sent.length, 4);
}

test('only changes and heartbeats are sent, and an unreachable device waits for a change', async () => {
  const fixture = await connected();
  const { report, sent } = fixture;
  await reportSeek(fixture);
  await checkHeartbeat(fixture);
  await report(playing({ position: 430, playing: false }));
  await report(null);
  await report(null);
  assert.deepEqual(sent.slice(4).map((playback) => playback?.playing), [false, undefined]);
});

test('messages to one device keep their order and skip to the latest state', async () => {
  const { handoff, state, sent } = await connected();
  const gate = Promise.withResolvers<void>();
  state.gate = gate.promise;
  handoff.update(playing());
  handoff.update(playing({ position: 500 }));
  handoff.update(playing({ position: 500, playing: false }));
  assert.equal(sent.length, 2);
  gate.resolve();
  await settle();
  assert.equal(sent.length, 3);
  assert.equal(sent[2]?.playing, false);
});

test('unknown devices and invalid playback are ignored, and a pause request is passed on', async () => {
  const { handoff, state, hear } = new HandoffFixture();
  hear(playing());
  assert.equal(handoff.offer, null);
  handoff.connect([phone]);
  await settle();
  hear(playing({ position: -1 }));
  assert.equal(handoff.offer, null);
  handoff.handleEvent({ type: 'pause' });
  assert.equal(state.paused, 1);
  for (const patch of [{ speed: 9 }, { duration: Number.NaN }, { position: 90_000 }, { media: null }, { playing: 1 }, { room: undefined }]) {
    assert.equal(parseDevicePlayback({ ...playing(), ...patch }), null);
  }
});

async function acceptRequestedPass({ handoff, hear, joined, pauses }: HandoffFixture) {
  hear(playing({ room: true }));
  handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: 'unasked' });
  assert.deepEqual(joined, []);
  await handoff.askToJoin(phone);
  assert.equal(handoff.asking?.id, 'phone');
  handoff.handleEvent({ type: 'joinAnswered', device: 'other', invite: 'wrong' });
  handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: 'pass' });
  handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: 'again' });
  assert.deepEqual(joined, ['pass']);
  assert.deepEqual(pauses, []);
}

test('joining the room of another device needs its answer, and only the one asked for counts', async () => {
  const fixture = await connected();
  const { handoff, time, failures } = fixture;
  await acceptRequestedPass(fixture);
  await handoff.askToJoin(phone);
  handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: null });
  assert.deepEqual(failures, ['declined']);
  await handoff.askToJoin(phone);
  await time.advance(JOIN_REQUEST_MS);
  assert.equal(handoff.asking, null);
  assert.deepEqual(failures, ['declined', 'unreachable']);
  handoff.dispose();
});

test('a linked device gets the room pass at once, and nobody else does', async () => {
  const { handoff, state, ask } = await connected();
  assert.deepEqual(await ask('phone'), [{ device: 'phone', invite: null }]);
  state.room = 1;
  assert.deepEqual(await ask('stranger'), []);
  assert.deepEqual(await ask('phone'), [{ device: 'phone', invite: 'pass' }]);
  state.passFails = true;
  assert.deepEqual(await ask('phone'), [{ device: 'phone', invite: null }]);
  handoff.dispose();
  assert.deepEqual(await ask('phone'), []);
});

test('an answer that does not arrive is sent twice more, but only while still in that room', async () => {
  const { handoff, state, attempts } = await connected();
  assert.equal(await attempts(1), 1);
  state.room = 1;
  assert.equal(await attempts(1), 2);
  assert.equal(await attempts(9), 3);
  assert.equal(await attempts(9, () => { state.room = 2; }), 1);
  assert.equal(await attempts(9, () => handoff.connect([])), 1);
  handoff.connect([phone]);
  assert.equal(await attempts(9, () => handoff.dispose()), 1);
});

test('every valid or empty report is passed on, also while its offer is hidden', async () => {
  const { handoff, reports, hear } = await connected();
  reports.length = 0;
  hear(playing({ room: true }));
  handoff.dismiss('phone');
  hear(playing({ room: true, position: 110 }));
  hear(null);
  hear(playing({ position: -1 }));
  hear(playing());
  assert.deepEqual(reports, [true, true, null, false]);
  handoff.dispose();
});

async function cancelAndDismiss({ handoff, hear, joined }: HandoffFixture) {
  hear(playing({ room: true }));
  const approve = () => handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: 'pass' });
  await handoff.askToJoin(phone);
  handoff.cancelJoin();
  approve();
  await handoff.askToJoin(phone);
  handoff.dismiss('phone');
  approve();
  assert.deepEqual(joined, []);
}

test('a cancelled or dismissed request ignores a late approval, and a closed room offer stays closed', async () => {
  const fixture = await connected();
  const { handoff, hear, position } = fixture;
  await cancelAndDismiss(fixture);
  hear(playing({ room: true, playing: false }));
  hear(playing({ room: true, position: 300 }));
  assert.equal(position(), undefined);
  hear(playing({ playing: false, position: 310 }));
  assert.equal(position(), 310);
  handoff.update(playing({ room: true, position: 320 }));
  assert.equal(position(), undefined);
  handoff.dispose();
});

test('a room offer disappears once its device cannot be reached', async () => {
  const { handoff, state, hear, position } = await connected();
  hear(playing({ room: true, playing: false }));
  assert.equal(position(), 100);
  state.offline = true;
  handoff.refresh();
  await settle();
  assert.equal(position(), undefined);
  handoff.dispose();
});

test('asking another device replaces a request whose offer disappeared', async () => {
  const tablet = { id: 'tablet', name: 'Tablet' };
  const { handoff, joined, hearFrom } = await connected(null, [phone, tablet]);
  hearFrom('phone', playing({ room: true }));
  await handoff.askToJoin(phone);
  hearFrom('phone', null);
  hearFrom('tablet', playing({ room: true }));
  await handoff.askToJoin(tablet);
  assert.equal(handoff.asking?.id, 'tablet');
  handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: 'late' });
  handoff.handleEvent({ type: 'joinAnswered', device: 'tablet', invite: 'pass' });
  assert.deepEqual(joined, ['pass']);
  handoff.dispose();
});

test('a profile switch is told at once while nothing plays, and only once', async () => {
  const { handoff, state, sentAs, report } = await connected();
  assert.deepEqual(sentAs, [sem]);
  await report(null);
  state.profile = anna;
  await report(null);
  await report(null);
  assert.deepEqual(sentAs, [sem, anna]);
  state.profile = { ...anna, name: 'Anna B' };
  await report(null);
  assert.equal(sentAs.at(-1)?.name, 'Anna B');
  handoff.dispose();
});

test('a device without a profile counts as main and an invalid one is ignored', async () => {
  const { handoff, state, hear } = await connected();
  assert.deepEqual(handoff.presence('phone'), { state: 'online', playback: null });
  state.profile = anna;
  assert.equal(handoff.presence('phone').profile?.id, 'main');
  hear(null, anna);
  assert.equal(handoff.presence('phone').profile, undefined);
  for (const profile of [{ id: 'A'.repeat(32), name: 'Anna' }, { id: 'main', name: 'A\nB' }, 'main', { id: 'main' }]) {
    assert.equal(parseDeviceProfile(profile), null);
  }
});

test('the solo playback of another profile is never offered or paused, but its room can be joined', async () => {
  const { handoff, pauses, hear } = await connected();
  hear(playing(), anna);
  assert.equal(handoff.offer, null);
  hear(playing({ room: true, roomName: 'Anna · 2P9HJD' }), anna);
  assert.equal(continueLabel(handoff.offer!), 'Join Anna');
  assert.equal(handoff.take('phone'), null);
  assert.deepEqual(pauses, []);
  hear(playing({ room: true, roomName: 'Anna · 2P9HJD' }));
  assert.equal(continueLabel(handoff.offer!), 'Join here too');
});

test('a room that an own device is already in is offered once, through that device', async () => {
  const tablet = { id: 'tablet', name: 'Tablet' };
  const { handoff, hearFrom } = await connected(null, [phone, tablet]);
  const shared = playing({ room: true, roomName: 'Anna · 2P9HJD' });
  hearFrom('phone', shared, anna);
  hearFrom('tablet', shared, sem);
  assert.deepEqual(handoff.offers.map(({ device }) => device.id), ['tablet']);
  hearFrom('tablet', null, sem);
  assert.deepEqual(handoff.offers.map(({ device }) => device.id), ['phone']);
});

test('the profile in the request decides between the pass and an invitation', async () => {
  const { state, ask, hear } = await connected();
  state.room = 1;
  hear(null, sem);
  assert.deepEqual(await ask('phone', anna), [{ device: 'phone', invite: 'ticket for ' + anna.id }]);
  assert.equal(state.invited, 1);
  hear(null, anna);
  assert.deepEqual(await ask('phone', sem), [{ device: 'phone', invite: 'pass' }]);
  state.profile = anna;
  assert.deepEqual(await ask('phone'), [{ device: 'phone', invite: 'ticket for main' }]);
  assert.deepEqual(await ask('phone', { id: 'bad', name: '' }), []);
});

test('a pause or an answer for another profile has no effect', async () => {
  const { handoff, state, joined, failures } = await connected();
  state.profile = anna;
  handoff.handleEvent({ type: 'pause' });
  handoff.handleEvent({ type: 'pause', profile: sem });
  assert.equal(state.paused, 0);
  await handoff.askToJoin(phone);
  state.profile = sem;
  handoff.handleEvent({ type: 'joinAnswered', device: 'phone', invite: 'pass' });
  assert.deepEqual([joined, failures, handoff.asking], [[], [], null]);
});
