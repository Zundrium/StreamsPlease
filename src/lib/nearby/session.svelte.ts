import type { BackendCall } from '$lib/backend/command-contract';
import type { RoomChannel } from '$lib/room/protocol';
import { isRecord } from '$lib/shared/guards';
import {
  comparison, validDevice, validName,
  type Comparison, type NearbyDevice, type NearbyTarget
} from './types';

const DECLINED = 'Linking was cancelled. Select a device to try again.';
const REFUSED = 'The other device did not confirm the codes. Select a device to try again.';
const INTERRUPTED = 'The connection ended before linking finished. Select a device to try again.';

export class NearbySession {
  name = $state('');
  devices = $state.raw<NearbyDevice[]>([]);
  prompt = $state.raw<Comparison | null>(null);
  waiting = $state(false);
  matched = $state(false);
  pending = $state('');
  message = $state('');
  unavailable = $state(false);
  private session = '';
  private offer = 0;
  private readonly call: BackendCall;
  private readonly channel: () => RoomChannel;

  constructor(call: BackendCall, channel: () => RoomChannel) {
    this.call = call;
    this.channel = channel;
  }

  private open(current: () => boolean): RoomChannel {
    const channel = this.channel();
    channel.onmessage = event => {
      if (current()) this.receive(event);
    };
    return channel;
  }

  listen(): RoomChannel {
    this.hide();
    const { offer } = this;
    return this.open(() => this.offer === offer);
  }

  private receive(value: unknown): void {
    if (!isRecord(value)) return;
    if (value.type === 'unavailable') this.fail();
    if (value.type === 'visible' && validName(value.name)) this.visible(value.name);
    if (value.type === 'devices' && Array.isArray(value.devices)) this.updateDevices(value.devices);
    if (value.type === 'compare' && !this.prompt) this.compare(value);
    if (value.type === 'dismiss' && this.prompt?.request === value.request) this.dismiss(value.matched);
  }

  private visible(name: string): void {
    if (this.matched && !this.pending) {
      this.message ||= INTERRUPTED;
      this.clearPrompt();
    }
    this.name = name;
  }

  private compare(value: Record<string, unknown>): void {
    this.prompt = comparison(value);
    if (this.prompt) this.message = '';
  }

  private updateDevices(values: unknown[]): void {
    const devices = values.slice(0, 32).filter(validDevice);
    const found = new Map(devices.map(device => [device.id, device]));
    const kept = this.devices.flatMap(({ id }) => found.get(id) ?? []);
    this.devices = [...new Set([...kept, ...found.values()])];
  }

  private fail(): void {
    if (!this.pending) this.clearPrompt();
    this.name = '';
    this.unavailable = true;
  }

  private dismiss(matched: unknown): void {
    if (matched === true && this.waiting) {
      this.matched = true;
      return;
    }
    if (!this.pending) this.message ||= REFUSED;
    this.clearPrompt();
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
    this.message = accept ? '' : DECLINED;
    try {
      await this.call('nearby_confirm', { request, accept });
    } catch {
      if (this.prompt?.request !== request) return;
      this.message ||= REFUSED;
      this.clearPrompt();
    }
  }

  async browse(): Promise<void> {
    const session = this.session = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const onEvent = this.open(() => this.session === session);
    await this.call('nearby_browse', { session, onEvent }).catch(() => undefined);
    if (this.session !== session) return;
    this.session = '';
    this.devices = [];
    this.unavailable = true;
  }

  async choose(peer: string, connect: (target: NearbyTarget) => Promise<void>): Promise<void> {
    const { session } = this;
    if (!session || this.pending || this.prompt || !this.devices.some(device => device.id === peer)) return;
    this.pending = peer;
    this.message = '';
    await connect({ session, peer }).finally(() => {
      if (this.session === session) this.finishSelection();
    });
  }

  private finishSelection(): void {
    this.clearPrompt();
    this.pending = '';
  }

  hide(): void {
    this.offer++;
    this.name = '';
    if (!this.pending) this.clearPrompt();
  }

  cancel(): void {
    this.message = DECLINED;
    this.stop();
  }

  stop(): void {
    const { session } = this;
    this.session = '';
    this.devices = [];
    this.unavailable = false;
    this.finishSelection();
    this.hide();
    if (session) void this.call('nearby_stop', { session }).catch(() => undefined);
  }
}
