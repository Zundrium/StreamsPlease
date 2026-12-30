import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { PREVIEW_PEOPLE } from '$lib/backend/preview/social';
import type { RoomMedia } from '$lib/room/protocol';
import type { LinkedDevice } from '$lib/sync/types';
import { FakeDevice } from './device-fakes.svelte.ts';
import { FakeNetwork } from './fake-network.ts';
import { FakeStorage, FakeTime, media, settle } from '../room/room-fakes.ts';

const { self, alice, jo } = PREVIEW_PEOPLE;
const HASH = 'a'.repeat(40);
export const link: RoomMedia = {
  magnet: `magnet:?xt=urn:btih:${HASH}`, title: 'Home video', episode: '', slug: `torrent-${HASH}`, imageUrl: '', quality: ''
};
export const other = { ...media('09'), magnet: `magnet:?xt=urn:btih:${'b'.repeat(40)}`, slug: 'other', anilistId: 9 };

export function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { opened: promise, open: resolve };
}

export class DeviceRoom {
  readonly time = new FakeTime();
  readonly network = new FakeNetwork(this.time);
  private readonly storage = new FakeStorage();
  readonly pc: FakeDevice;
  readonly phone: FakeDevice;
  readonly friend: FakeDevice;
  readonly target: LinkedDevice;

  constructor(android: boolean, befriended: boolean) {
    this.pc = new FakeDevice(this.network, { ...self, name: 'Sem' }, { friends: befriended ? [alice, jo] : [alice] });
    this.phone = new FakeDevice(this.network, { ...jo, name: 'Phone' }, {
      friends: befriended ? [alice, self] : [alice], android, clockOffset: 7_000
    });
    this.friend = new FakeDevice(this.network, alice, { clockOffset: -3_000 });
    this.target = { id: this.pc.id, name: 'Sem' };
  }

  dispose() {
    for (const device of [this.pc, this.phone, this.friend]) device.dispose();
    this.storage.dispose();
  }

  readonly openPhone = async () => {
    void this.phone.together.init();
    await settle();
    this.pc.link(this.phone);
    this.phone.link(this.pc);
    await settle();
  };

  readonly pass = async (ms: number) => {
    await this.time.advance(ms);
    await settle();
  };

  readonly near = (device: FakeDevice, tolerance = 0.5) => {
    const position = this.pc.position;
    assert.ok(Math.abs(device.position - position) < tolerance, `${device.position} is not near ${position}`);
  };

  readonly startRoom = async (item: RoomMedia = link) => {
    await this.pc.play(item, 100);
    await this.pass(3_000);
    await this.friend.together.join(this.pc.room.invite);
    await this.pass(10_000);
  };
}

export async function setup(t: TestContext, { android = true, befriended = false, open = true } = {}) {
  const fixture = new DeviceRoom(android, befriended);
  t.after(() => fixture.dispose());
  await Promise.all([fixture.pc.together.init(), fixture.friend.together.init()]);
  if (open) await fixture.openPhone();
  return fixture;
}

export async function activeRoom(t: TestContext) {
  const room = await setup(t);
  await room.startRoom();
  return room;
}
