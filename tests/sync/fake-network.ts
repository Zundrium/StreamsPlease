import { previewInvite } from '$lib/backend/preview/social';
import type { RoomEvent, RoomOutbound } from '$lib/room/protocol';
import type { RoomSessionTransport } from '$lib/room/session.svelte';
import { friendCodeFromInvite, friendId } from '$lib/social/codes';
import type { FakeTime } from '../room/room-fakes.ts';
import type { FakeDevice } from './device-fakes.svelte.ts';

const LATENCY_MS = 20;

type Peer = { id: number; person: number; device: FakeDevice; pass: string };
type HostedRoom = {
  host: FakeDevice; pass: string; peers: Peer[]; cache: Map<string, RoomEvent>; lastId: number;
  tickets: Map<string, string>; parties: Map<string, number>;
};

export class FakeNetwork {
  readonly time: FakeTime;
  readonly rooms = new Map<string, HostedRoom>();
  hosting: Promise<void> = Promise.resolve();
  joining: Promise<void> = Promise.resolve();
  private passes = 0;

  constructor(time: FakeTime) {
    this.time = time;
  }

  newPass(): string {
    this.passes += 1;
    return 'ybndrfg8ejkmcpqxot1uwisza345h769'[this.passes].repeat(52);
  }

  ticket(room: HostedRoom, party: string): string {
    const known = [...room.tickets].find(([, other]) => other === party)?.[0];
    const ticket = known ?? this.newPass();
    room.tickets.set(ticket, party);
    return ticket;
  }

  roomOf(device: FakeDevice): { room: HostedRoom; peer: Peer | undefined } | undefined {
    for (const room of this.rooms.values()) {
      const peer = room.peers.find((other) => other.device === device);
      if (peer || room.host === device) return { room, peer };
    }
  }

  deliver(device: FakeDevice, event: RoomEvent, still: () => boolean): void {
    this.time.setTimer(() => { if (still()) device.emit(structuredClone(event)); }, LATENCY_MS);
  }

  toPeer(room: HostedRoom, peer: Peer, event: RoomEvent): void {
    this.deliver(peer.device, event, () => room.peers.includes(peer));
  }

  toHost(room: HostedRoom, event: RoomEvent): void {
    this.deliver(room.host, event, () => this.rooms.get(room.host.id) === room);
  }

  drop(room: HostedRoom, peer: Peer, reason: 'left' | 'lost' | 'removed'): void {
    room.peers = room.peers.filter((other) => other !== peer);
    this.toHost(room, { type: 'peerLeft', id: peer.id, reason });
  }

  leave(device: FakeDevice): void {
    const found = this.roomOf(device);
    if (!found) return;
    if (found.peer) return this.drop(found.room, found.peer, 'left');
    this.rooms.delete(device.id);
    for (const { device: guest } of found.room.peers) guest.emit({ type: 'closed', reason: 'ended' });
  }
}

export class FakeRoomTransport implements RoomSessionTransport {
  private readonly network: FakeNetwork;
  private readonly device: FakeDevice;
  private calls = 0;

  constructor(network: FakeNetwork, device: FakeDevice) {
    this.network = network;
    this.device = device;
  }

  async host() {
    this.calls += 1;
    this.network.leave(this.device);
    await this.network.hosting;
    const { host, pass } = { host: this.device, pass: this.network.newPass() };
    this.network.rooms.set(host.id, {
      host, pass, peers: [], cache: new Map(), lastId: 0, tickets: new Map(), parties: new Map()
    });
    return { invite: previewInvite(this.device.person) };
  }

  async join(invite: string, name: string) {
    this.network.leave(this.device);
    this.device.joins += 1;
    const call = ++this.calls;
    await this.network.joining;
    if (call !== this.calls) throw new Error('The room was left before it was ready.');
    if (this.device.joinError) throw new Error(this.device.joinError);
    const room = this.network.rooms.get(friendId(friendCodeFromInvite(invite)));
    if (!room) throw new Error('The room has ended.');
    return this.admit(room, invite.split('#')[1], name);
  }

  private seat(room: HostedRoom, pass: string): Peer {
    const party = room.tickets.get(pass) ?? '';
    const sharing = room.peers.find((peer) => peer.pass === pass || peer.person === room.parties.get(party));
    const owner = room.pass === pass ? 0 : sharing?.person;
    room.lastId += 1;
    if (party) room.parties.set(party, owner ?? room.lastId);
    return {
      id: room.lastId, person: owner ?? room.lastId, device: this.device,
      pass: owner === 0 ? room.pass : sharing?.pass ?? this.network.newPass()
    };
  }

  private admit(room: HostedRoom, pass: string, name: string) {
    const peer = this.seat(room, pass);
    room.peers.push(peer);
    this.network.toHost(room, { type: 'peerJoined', id: peer.id, person: peer.person, name, friendCode: this.device.person.code });
    this.network.toPeer(room, peer, { type: 'link', status: 'connected' });
    for (const event of room.cache.values()) this.network.toPeer(room, peer, event);
    return { selfId: peer.person, hostName: room.host.room.hostName, friendCode: this.device.person.code };
  }

  send(message: RoomOutbound): void {
    const found = this.network.roomOf(this.device);
    if (!found) return;
    const { room, peer } = found;
    if (peer) this.fromPeer(room, peer, message);
    else this.fromHost(room, message);
  }

  async remove(id: number): Promise<void> {
    const room = this.network.rooms.get(this.device.id);
    if (!room) return;
    for (const peer of room.peers.filter(({ person }) => person === id)) {
      this.network.drop(room, peer, 'removed');
      peer.device.emit({ type: 'closed', reason: 'removed' });
    }
  }

  async lock(): Promise<void> {}

  async leave(): Promise<void> {
    this.calls += 1;
    this.network.leave(this.device);
  }

  private fromPeer(room: HostedRoom, { id }: Peer, message: RoomOutbound): void {
    if (message.type === 'status') this.network.toHost(room, { type: 'peerStatus', id, status: message.status });
    if (message.type === 'ping') this.network.toHost(room, { ...message, type: 'peerPing', id });
    if (message.type === 'playback') this.network.toHost(room, { type: 'peerPlayback', id, playing: message.playing });
    if (message.type === 'enqueue') this.network.toHost(room, { type: 'peerEnqueue', id, media: message.media });
    if (message.type === 'dequeue') this.network.toHost(room, { type: 'peerDequeue', id, item: message.item });
  }

  private fromHost(room: HostedRoom, message: RoomOutbound): void {
    if (message.type === 'pong') {
      const { id, ...pong } = message;
      const peer = room.peers.find((other) => other.id === id);
      if (peer) this.network.toPeer(room, peer, pong);
    } else if (message.type === 'state' || message.type === 'roster' || message.type === 'queue') {
      room.cache.set(message.type, message);
      for (const peer of room.peers) this.network.toPeer(room, peer, message);
    }
  }
}
