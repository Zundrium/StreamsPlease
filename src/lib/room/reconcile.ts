import { TICK_MS, type RoomState, type SetTimer } from '$lib/room/protocol';
import {
  EMPTY_MEMORY,
  reconcile,
  type LocalPlayback,
  type PlaybackPort,
  type PlayerAction,
  type ReconcileMemory
} from '$lib/room/playback-plan';

export type ReconcilerOptions = {
  port: PlaybackPort;
  now: () => number;
  setTimer: SetTimer;
  onWake: () => void;
  correctDrift: boolean;
};

export type ReconcileClock = { hostNow: number; synced: boolean; ready: boolean };

const SAME_START_MS = 5;

export class Reconciler {
  private readonly options: ReconcilerOptions;
  private memory: ReconcileMemory = { ...EMPTY_MEMORY };
  private attached = true;
  private busy = false;
  private staleUntil = 0;
  private unsettled = false;
  private settleDeadline = 0;
  private startAt: number | null = null;
  private cancelStart: (() => void) | null = null;
  private disposed = false;

  static forRoom(
    { port, now, setTimer }: Pick<ReconcilerOptions, 'port' | 'now' | 'setTimer'>,
    onWake: () => void,
    correctDrift: boolean
  ): Reconciler {
    return new Reconciler({ port, now, setTimer, onWake, correctDrift });
  }

  constructor(options: ReconcilerOptions) {
    this.options = options;
  }

  get hasMedia(): boolean {
    return this.memory.mediaSeq !== null;
  }

  isSettled(target: RoomState): boolean {
    this.expireStale();
    return (
      target.media !== null &&
      this.memory.mediaSeq === target.mediaSeq &&
      this.memory.epoch === target.epoch &&
      !this.unsettled
    );
  }

  adopt(target: RoomState): void {
    this.memory = {
      ...EMPTY_MEMORY,
      mediaSeq: target.mediaSeq,
      epoch: target.epoch,
      alignedPosition: target.position,
      speed: target.speed
    };
  }

  release(): void {
    this.clearStart();
    this.memory = { ...EMPTY_MEMORY };
    this.staleUntil = 0;
    this.unsettled = false;
  }

  setAttached(attached: boolean, local: LocalPlayback): void {
    if (attached && !this.attached && !local.loaded) this.memory = { ...EMPTY_MEMORY };
    this.attached = attached;
  }

  localChanged(): void {
    this.staleUntil = 0;
    if (!this.busy) this.unsettled = false;
  }

  run(target: RoomState, local: LocalPlayback, clock: ReconcileClock): void {
    if (this.disposed || this.busy) return;
    this.expireStale();
    if (this.staleUntil > 0) return;
    const now = this.options.now();
    const context = { ...clock, now, attached: this.attached, correctDrift: this.options.correctDrift };
    const { action, memory } = reconcile(target, local, this.memory, context);
    this.memory = memory;
    this.apply(action, now);
  }

  private apply(action: PlayerAction | null, now: number): void {
    if (action?.type === 'play' && action.at !== null) {
      this.scheduleStart(action.at, now);
      return;
    }
    this.clearStart();
    if (action) this.perform(action, now);
  }

  dispose(): void {
    this.disposed = true;
    this.clearStart();
  }

  private expireStale(): void {
    const now = this.options.now();
    if (now >= this.staleUntil) this.staleUntil = 0;
    if (!this.busy && now >= this.settleDeadline) this.unsettled = false;
  }

  private scheduleStart(at: number, now: number): void {
    if (this.startAt !== null && Math.abs(this.startAt - at) < SAME_START_MS) return;
    this.clearStart();
    this.startAt = at;
    this.cancelStart = this.options.setTimer(() => {
      this.startAt = null;
      this.cancelStart = null;
      this.options.onWake();
    }, Math.max(0, at - now));
  }

  private clearStart(): void {
    this.cancelStart?.();
    this.cancelStart = null;
    this.startAt = null;
  }

  private perform(action: PlayerAction, now: number): void {
    const { port } = this.options;
    if (action.type !== 'speed') this.staleUntil = now + TICK_MS;
    switch (action.type) {
      case 'stop': return this.track(() => port.stop(), true);
      case 'load': return this.track(() => port.load(action.media, action.position), true);
      case 'seek': return this.track(() => this.seek(action), action.settle);
      case 'pause': return this.track(() => port.setPaused(true), false);
      case 'play': return this.track(() => port.setPaused(false), false);
      case 'speed': return this.track(() => port.setSpeed(action.speed), false);
    }
  }

  private async seek(action: Extract<PlayerAction, { type: 'seek' }>): Promise<void> {
    if (action.pause) await this.options.port.setPaused(true);
    this.options.port.seek(action.position);
  }

  private track(start: () => Promise<void>, unsettles: boolean): void {
    this.busy = true;
    this.unsettled ||= unsettles;
    const finish = () => this.finish(unsettles);
    let operation: Promise<void>;
    try {
      operation = start();
    } catch (reason) {
      operation = Promise.reject(reason);
    }
    operation.then(finish, finish);
  }

  private finish(unsettles: boolean): void {
    this.busy = false;
    if (this.disposed) return;
    if (unsettles) this.settleDeadline = this.options.now() + TICK_MS;
    this.options.onWake();
  }
}
