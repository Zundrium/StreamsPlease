import { untrack } from 'svelte';
import type { RoomCloseReason, SetTimer } from '$lib/room/protocol';
import type { WatchTogether } from '$lib/social/together.svelte';
import type { DeviceHandoff, JoinFailure } from '$lib/sync/handoff.svelte';
import type { DevicePlayback, LinkedDevice } from '$lib/sync/types';

export const JOIN_RETRY_MS = 30_000;
export const MAX_JOIN_RETRY_MS = 600_000;
export const BLOCK_LIFT_MS = 120_000;

export type DevicePlayer = { busy: boolean; visible: boolean };

type Attempt = { device: string; automatic: boolean; generation: number; profile: string };

type Options = {
  automatic: boolean;
  handoff: DeviceHandoff;
  together: WatchTogether;
  player: () => DevicePlayer;
  setTimer?: SetTimer;
};

const startTimer: SetTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

export class DeviceJoin {
  private blocked = $state.raw<string[]>([]);
  private held = $state.raw<string[]>([]);
  private attempt = $state.raw<Attempt | null>(null);
  private accepted = $state.raw<{ device: LinkedDevice; invite: string } | null>(null);
  private readonly options: Options;
  private readonly setTimer: SetTimer;
  private readonly inRoom = new Set<string>();
  private readonly idle = new Map<string, () => void>();
  private readonly retries = new Map<string, () => void>();
  private readonly failures = new Map<string, number>();
  private manual = false;
  private profile: string;

  constructor(options: Options) {
    this.options = options;
    this.profile = options.handoff.profile.id;
    this.setTimer = options.setTimer ?? startTimer;
  }

  // Runs in an effect, so everything it decides on has to be reactive.
  update = (): void => {
    this.switchProfile(this.options.handoff.profile.id);
    this.yieldToPlayer();
    const { accepted } = this;
    const device = this.candidate();
    const { room, social } = this.options.together;
    if (room.role === 'connecting' || social.connecting) return;
    untrack(() => {
      if (accepted) void this.join(accepted.device, accepted.invite);
      else if (device) {
        this.manual = false;
        void this.options.handoff.askToJoin(device);
      }
    });
  };

  private switchProfile(id: string): void {
    if (id === this.profile) return;
    this.profile = id;
    untrack(() => {
      this.accepted = null;
      this.blocked = [];
      for (const device of [...this.retries.keys()]) this.resetRetry(device);
    });
  }

  joinNow(device: LinkedDevice): void {
    this.unblock(device.id);
    this.resetRetry(device.id);
    this.attempt = null;
    this.manual = true;
    void this.options.handoff.askToJoin(device);
  }

  cancel(): void {
    this.accepted = null;
    this.options.handoff.cancelJoin();
  }

  dismiss(device: string): void {
    const { handoff } = this.options;
    if (handoff.offers.some((offer) => offer.room && offer.device.id === device)) this.block([device]);
    handoff.dismiss(device);
  }

  // Nothing playing can mean the next video of a room is loading, so that only counts after a while.
  reported(device: string, playback: DevicePlayback | null): void {
    if (playback?.room) {
      this.inRoom.add(device);
      this.stopIdle(device);
    } else if (playback) this.leftRoom(device);
    else if (!this.idle.has(device)) this.startIdle(device);
  }

  received(device: LinkedDevice, invite: string): void {
    this.accepted = { device, invite };
  }

  failed(device: LinkedDevice, failure: JoinFailure): void {
    this.hold(device.id, JOIN_RETRY_MS);
    if (!this.manual) return;
    this.options.together.social.notify(failure === 'declined'
      ? `${device.name} is not in a room you can join right now.`
      : failure === 'outdated' ? `Update StreamsPlease on ${device.name} to join it with this profile.`
      : `${device.name} could not be reached. Open StreamsPlease there and try again.`, true);
  }

  left(reason: RoomCloseReason | null, profile = this.profile): void {
    const devices = new Set(this.inRoom);
    if (this.attempt) devices.add(this.attempt.device);
    this.attempt = null;
    if (profile !== this.options.handoff.profile.id) return;
    if (reason === null || reason === 'removed') this.block([...devices]);
    else for (const device of devices) this.hold(device, JOIN_RETRY_MS);
  }

  dispose(): void {
    for (const device of [...this.retries.keys()]) this.release(device);
    for (const cancel of this.idle.values()) cancel();
    this.idle.clear();
    this.accepted = null;
  }

  private candidate(): LinkedDevice | undefined {
    const { automatic, handoff } = this.options;
    const offer = handoff.offers.find(({ device, room, profile }) => room && !profile && !this.blocked.includes(device.id) && !this.held.includes(device.id));
    return automatic && !this.attempt && !handoff.asking && this.isFree() ? offer?.device : undefined;
  }

  private isFree(): boolean {
    const { room, waiting, opening, panel } = this.options.together;
    if (panel === 'devices') return false;
    const { busy, visible } = this.options.player();
    return (room.role === 'solo' || room.idleHost) && !waiting && !opening && visible && !busy;
  }

  // A failed attempt reopens the own room while it still runs, so the attempt lasts until join returns.
  private async join(device: LinkedDevice, invite: string): Promise<void> {
    this.accepted = null;
    const automatic = !this.manual;
    if (automatic && !this.isFree()) return;
    const { together } = this.options;
    const joining = together.join(invite, automatic, () => this.yieldToPlayer());
    const attempt = { device: device.id, automatic, generation: together.room.generation, profile: this.profile };
    this.attempt = attempt;
    const outcome = await joining;
    if (outcome === 'joined') this.failures.delete(device.id);
    if (outcome === 'joined' || this.attempt !== attempt) return;
    if (outcome === 'cancelled') return this.left(null, attempt.profile);
    this.attempt = null;
    this.backOff(device.id);
  }

  // The generation tells this attempt apart from another room that is connecting.
  private yieldToPlayer(): void {
    const { attempt } = this;
    const { together, player } = this.options;
    if (!attempt?.automatic || together.room.role !== 'connecting' || together.room.generation !== attempt.generation || !player().busy) return;
    this.attempt = null;
    untrack(() => void together.leave());
  }

  private backOff(device: string): void {
    const failures = this.failures.get(device) ?? 0;
    this.failures.set(device, failures + 1);
    this.hold(device, Math.min(JOIN_RETRY_MS * 2 ** failures, MAX_JOIN_RETRY_MS));
  }

  private hold(device: string, ms: number): void {
    this.release(device);
    this.held = [...this.held, device];
    this.retries.set(device, this.setTimer(() => this.release(device), ms));
  }

  private release(device: string): void {
    this.retries.get(device)?.();
    this.retries.delete(device);
    this.held = this.held.filter((id) => id !== device);
  }

  private resetRetry(device: string): void {
    this.failures.delete(device);
    this.release(device);
  }

  private startIdle(device: string): void {
    this.stopIdle(device);
    this.idle.set(device, this.setTimer(() => this.leftRoom(device), BLOCK_LIFT_MS));
  }

  private stopIdle(device: string): void {
    this.idle.get(device)?.();
    this.idle.delete(device);
  }

  private leftRoom(device: string): void {
    this.stopIdle(device);
    this.resetRetry(device);
    this.inRoom.delete(device);
    this.unblock(device);
  }

  private block(devices: string[]): void {
    this.blocked = [...new Set([...this.blocked, ...devices])];
    for (const device of devices) if (this.idle.has(device)) this.startIdle(device);
  }

  private unblock(device: string): void {
    this.blocked = this.blocked.filter((id) => id !== device);
  }
}
