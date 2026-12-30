import {
  QUEUE_BROADCAST_INTERVAL_MS,
  ROSTER_BROADCAST_INTERVAL_MS,
  STATE_BROADCAST_INTERVAL_MS,
  type Participant,
  type QueueItem,
  type RoomState,
  type RoomTransport,
  type SetTimer
} from '$lib/room/protocol';

type HostSource = {
  readonly roomState: RoomState;
  readonly roster: Participant[];
  readonly queue: QueueItem[];
};

type BroadcastOptions = {
  transport: RoomTransport;
  setTimer: SetTimer;
  now: () => number;
};

class Throttle {
  private readonly setTimer: SetTimer;
  private readonly now: () => number;
  private readonly intervalMs: number;
  private readonly send: () => void;
  private cancelTimer: (() => void) | null = null;
  private sentAt = Number.NEGATIVE_INFINITY;

  constructor(setTimer: SetTimer, now: () => number, intervalMs: number, send: () => void) {
    this.setTimer = setTimer;
    this.now = now;
    this.intervalMs = intervalMs;
    this.send = send;
  }

  get lastSentAt(): number {
    return this.sentAt;
  }

  request(): void {
    if (this.cancelTimer) return;
    const wait = this.sentAt + this.intervalMs - this.now();
    if (wait <= 0) this.fire();
    else this.cancelTimer = this.setTimer(() => this.fire(), wait);
  }

  cancel(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private fire(): void {
    this.cancelTimer = null;
    this.sentAt = this.now();
    this.send();
  }
}

export class HostBroadcasts {
  readonly state: Throttle;
  readonly roster: Throttle;
  readonly queue: Throttle;

  constructor({ transport, setTimer, now }: BroadcastOptions, source: HostSource) {
    this.state = new Throttle(setTimer, now, STATE_BROADCAST_INTERVAL_MS, () =>
      transport.send({ type: 'state', state: source.roomState })
    );
    this.roster = new Throttle(setTimer, now, ROSTER_BROADCAST_INTERVAL_MS, () =>
      transport.send({ type: 'roster', participants: source.roster })
    );
    this.queue = new Throttle(setTimer, now, QUEUE_BROADCAST_INTERVAL_MS, () =>
      transport.send({ type: 'queue', items: source.queue })
    );
  }

  cancel(): void {
    this.state.cancel();
    this.roster.cancel();
    this.queue.cancel();
  }
}
