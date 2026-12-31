import type { BackendArgs, BackendCall } from '$lib/backend/command-contract';
import type { RoomChannel } from '$lib/room/protocol';
import type { SyncJournal } from '$lib/sync/journal';
import type { ProfileData } from '$lib/sync/profile';
import { ProfileSync } from '$lib/sync/session.svelte';
import type { LinkedDevice, ProfileLink, ProfileRead } from '$lib/sync/types';
import { fakeBackend } from './fake-backend.ts';

function localProfile(initial: ProfileData, call: BackendCall, onLinked?: (device: LinkedDevice) => void) {
  const saved = new Map<string, string>();
  const journal: SyncJournal = {
    read: async (key) => saved.get(key),
    save: async (key, value) => { saved.set(key, value); },
    remove: async (key) => { saved.delete(key); }
  };
  const state = { current: initial };
  const session = () => new ProfileSync({
    call, channel: () => ({ onmessage: () => undefined }), journal, onLinked,
    snapshot: () => state.current, apply: (next) => { state.current = next; }
  });
  return { state, session, saved, journal };
}

class ProfileFile {
  contents = '';
  revision = 0;
  reads = 0;
  writes = 0;
  online = true;
  conflict = false;

  get id(): string {
    return JSON.parse(this.contents).id;
  }

  read(requireOnline = false): ProfileRead {
    if (requireOnline && !this.online) throw new Error('Offline');
    this.reads++;
    return { contents: this.contents, revision: String(this.revision) };
  }

  write({ expected, contents }: BackendArgs<'profile_write'>): boolean {
    if (this.conflict) {
      this.conflict = false;
      this.revision++;
      return false;
    }
    if (String(this.revision) !== expected) return false;
    this.contents = contents;
    this.revision++;
    this.writes++;
    return true;
  }
}

function fileDevice(file: ProfileFile, initial: ProfileData) {
  let link: ProfileLink | null = null;
  const call = fakeBackend({
    profile_status: () => link,
    profile_select: ({ initial }) => {
      if (initial) file.contents = initial;
      link = { id: file.id, name: 'profile.json' };
      return link;
    },
    profile_disconnect: () => { link = null; },
    profile_read: () => file.read(true),
    profile_write: (args) => file.write(args)
  });
  return localProfile(initial, call);
}

export function createDrive() {
  const file = new ProfileFile();
  return {
    device: (initial: ProfileData) => fileDevice(file, initial),
    setOffline: (value: boolean) => { file.online = !value; },
    conflict: () => { file.conflict = true; },
    setSource: (source: string) => { file.contents = source; },
    reads: () => file.reads,
    writes: () => file.writes
  };
}

type Member = { version: number; removed: boolean };
let changes = 0;

class Machine extends ProfileFile {
  readonly name: string;
  readonly members = new Map<string, Member>();
  dials = 0;
  channel?: RoomChannel;
  listenError?: string;

  constructor(name: string) {
    super();
    this.name = name;
  }

  listen(onEvent: RoomChannel) {
    if (this.listenError) throw new Error(this.listenError);
    this.channel = onEvent;
  }

  get links(): string[] {
    return [...this.members].filter(([, { removed }]) => !removed).map(([id]) => id);
  }

  add(device: string) {
    this.members.delete(device);
    this.members.set(device, { version: ++changes, removed: false });
  }

  merge(peer: Machine): boolean {
    const before = this.links.join();
    for (const [id, member] of peer.members) {
      const known = this.members.get(id);
      if (id !== this.name && (!known || member.version > known.version)) this.members.set(id, member);
    }
    return this.links.join() !== before;
  }

  link(): ProfileLink | null {
    if (!this.links.length) return null;
    return { id: this.id, name: '', devices: this.links.map((id) => ({ id, name: id })) };
  }

  remove(device: string) {
    this.members.set(device, { version: ++changes, removed: true });
    return this.link();
  }
}

export class FakeHome {
  private readonly machines = new Map<string, Machine>();
  private offer?: { host: Machine; contents: string };
  private relay = Promise.resolve();

  device(name: string, initial: ProfileData, onLinked?: (device: LinkedDevice) => void) {
    const own = new Machine(name);
    this.machines.set(name, own);
    const call = this.backend(own);
    const local = localProfile(initial, call, onLinked);
    return { own, call, ...local, sync: local.session() };
  }

  private backend(own: Machine): BackendCall {
    return fakeBackend({
      profile_status: () => own.link(),
      device_listen: ({ onEvent }) => own.listen(onEvent),
      device_pair: ({ initial }) => this.pair(own, initial),
      device_pair_stop: () => { this.offer = undefined; },
      device_scan: () => 'code',
      device_link: () => this.link(own), device_nearby: () => this.link(own),
      device_remove: ({ device }) => own.remove(device),
      device_group: ({ device }) => this.group(own, device),
      profile_disconnect: () => { own.members.clear(); },
      profile_read: ({ device }) => this.reach(own, device).read(),
      profile_write: (args) => this.write(own, args)
    });
  }

  private async pair(host: Machine, contents: string) {
    this.offer = { host, contents };
    await this.relay;
    return { code: 'code', modules: '1', expiresIn: 300 };
  }

  private link(own: Machine): ProfileLink {
    if (!this.offer) throw new Error('Expired');
    const { host, contents } = this.offer;
    this.offer = undefined;
    this.share(host, own, contents);
    host.add(own.name);
    own.add(host.name);
    host.channel?.onmessage({ type: 'linked' });
    return own.link()!;
  }

  private share(host: Machine, own: Machine, contents: string) {
    if (host.links.length && own.links.length && host.id !== own.id) {
      const error = 'Both devices already belong to another group. Disconnect one of them first.';
      host.channel?.onmessage({ type: 'pairingFailed', error });
      throw new Error(error);
    }
    if (own.links.length) host.contents = own.contents;
    else own.contents = host.contents ||= contents;
  }

  private reach(own: Machine, id: string | null): Machine {
    if (!id) return own;
    own.dials++;
    const peer = this.machines.get(id);
    if (!peer?.online || !own.online || !peer.links.length) throw new Error('Not reachable');
    if (peer.members.get(own.name)?.removed) this.expel(own);
    if (!peer.links.includes(own.name)) throw new Error('Unknown');
    return peer;
  }

  private expel(own: Machine): never {
    own.members.clear();
    own.channel?.onmessage({ type: 'removed' });
    throw new Error('Removed');
  }

  private group(own: Machine, device: string) {
    const peer = this.reach(own, device);
    if (peer.merge(own)) peer.channel?.onmessage({ type: 'grouped' });
    return own.merge(peer) ? own.link() : null;
  }

  private write(own: Machine, args: BackendArgs<'profile_write'>) {
    const target = this.reach(own, args.device);
    if (!target.write(args)) return false;
    if (args.device) target.channel?.onmessage({ type: 'changed' });
    return true;
  }

  waitFor(ready: Promise<void>) {
    this.relay = ready;
  }

  offered() {
    return Boolean(this.offer);
  }

  writes() {
    return [...this.machines.values()].reduce((sum, machine) => sum + machine.writes, 0);
  }
}
