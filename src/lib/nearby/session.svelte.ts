import type { BackendCall } from '$lib/backend/command-contract';
import type { RoomChannel } from '$lib/room/protocol';
import { errorMessage } from '$lib/shared/errors';
import { isRecord } from '$lib/shared/guards';
import {
  comparison, validDevice, validName,
  type Comparison, type NearbyDevice, type NearbyKind, type NearbyTarget
} from './types';

export class NearbySession {
  name = $state('');
  devices = $state.raw<NearbyDevice[]>([]);
  prompt = $state.raw<Comparison | null>(null);
  waiting = $state(false);
  matched = $state(false);
  pending = $state('');
  error = $state('');
  private session = '';
  private generation = 0;
  private readonly call: BackendCall;
  private readonly channel: () => RoomChannel;

  constructor(call: BackendCall, channel: () => RoomChannel) {
    this.call = call;
    this.channel = channel;
  }

  listen(kind?: NearbyKind): RoomChannel {
    this.stop();
    const generation = this.generation;
    const channel = this.channel();
    channel.onmessage = event => {
      if (this.generation === generation) this.receive(event, kind);
    };
    return channel;
  }

  private receive(value: unknown, kind?: NearbyKind): void {
    if (!isRecord(value)) return;
    if (value.type === 'unavailable') this.unavailable();
    if (value.type === 'visible' && validName(value.name)) {
      if (this.matched) this.clearPrompt();
      this.name = value.name;
    }
    if (value.type === 'devices' && kind && Array.isArray(value.devices)) this.updateDevices(value.devices, kind);
    if (value.type === 'compare' && !this.prompt) this.prompt = comparison(value);
    if (value.type === 'dismiss' && this.prompt?.request === value.request) this.dismiss(value.matched);
  }

  private updateDevices(values: unknown[], kind: NearbyKind): void {
    const devices = values.slice(0, 32).filter(validDevice).filter(device => device.id.startsWith('tv-') === (kind === 'tv'));
    this.devices = [...new Map(devices.map(device => [device.id, device])).values()];
  }

  private unavailable(): void {
    this.clearPrompt();
    this.name = '';
    this.error = 'Nearby discovery is unavailable.';
  }

  private dismiss(matched: unknown): void {
    if (matched === true && this.waiting) this.matched = true;
    else this.clearPrompt();
  }

  private clearPrompt(): void {
    this.prompt = null;
    this.waiting = false;
    this.matched = false;
  }

  async decide(accept: boolean): Promise<void> {
    if (!this.prompt || this.waiting) return;
    const { request } = this.prompt;
    this.waiting = true;
    try {
      await this.call('nearby_confirm', { request, accept });
    } catch (reason) {
      if (this.prompt?.request !== request) return;
      this.waiting = false;
      this.error = errorMessage(reason);
    }
  }

  async browse(kind: NearbyKind): Promise<void> {
    const onEvent = this.listen(kind);
    const session = this.session = crypto.getRandomValues(new Uint32Array(4)).join('-');
    try {
      await this.call('nearby_browse', { kind, session, onEvent });
      if (this.session === session) this.error = 'Search stopped. Try again.';
    } catch (reason) {
      if (this.session === session) this.error = errorMessage(reason);
    }
    if (this.session === session) this.expire();
  }

  private expire(): void {
    this.session = '';
    this.generation++;
    this.devices = [];
    this.finishSelection();
  }

  async choose(peer: string, connect: (target: NearbyTarget) => Promise<void>): Promise<void> {
    if (!this.session || this.pending || !this.devices.some(device => device.id === peer)) return;
    const session = this.session;
    this.pending = peer;
    this.error = '';
    try {
      await connect({ session, peer });
    } catch (reason) {
      if (this.session === session) this.error = errorMessage(reason);
    } finally {
      if (this.session === session) this.finishSelection();
    }
  }

  private finishSelection(): void {
    this.clearPrompt();
    this.pending = '';
  }

  stop(): void {
    const session = this.session;
    this.expire();
    this.error = '';
    this.name = '';
    if (session) void this.call('nearby_stop', { session }).catch(() => undefined);
  }
}
