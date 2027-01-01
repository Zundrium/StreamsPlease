import { HostClock } from '$lib/room/clock';
import {
  CLOCK_BURST_INTERVAL_MS,
  CLOCK_BURST_SAMPLES,
  CLOCK_SAMPLE_INTERVAL_MS,
  GUEST_REQUEST_INTERVAL_MS,
  STATUS_HEARTBEAT_MS,
  STATUS_PROGRESS_INTERVAL_MS,
  TICK_MS,
  type GuestStatus,
  type Participant,
  type ParticipantPhase,
  type QueueItem,
  type RoomEvent,
  type RoomLinkStatus,
  type RoomMedia,
  type RoomOutbound,
  type RoomState,
  type RoomTransport,
  type SetTimer
} from '$lib/room/protocol';
import { ReadinessTracker } from '$lib/room/readiness';
import { IDLE_PLAYBACK, expectedPosition, type LocalPlayback, type PlaybackPort } from '$lib/room/playback-plan';
import { Reconciler } from '$lib/room/reconcile';

export type GuestControllerOptions = {
  transport: RoomTransport;
  port: PlaybackPort;
  now: () => number;
  setTimer: SetTimer;
  onChange?: () => void;
};

const MAX_PENDING_PINGS = 8;

export class GuestController {
  private readonly options: GuestControllerOptions;
  private readonly reconciler: Reconciler;
  private readonly readiness = new ReadinessTracker();
  private readonly clock = new HostClock();
  private readonly pings = new Map<number, number>();
  private state: RoomState | null = null;
  private lastSeq = -1;
  private participants: Participant[] = [];
  private items: QueueItem[] | null = null;
  private linkStatus: RoomLinkStatus = 'connected';
  private local: LocalPlayback = IDLE_PLAYBACK;
  private attached = true;
  private reported: GuestStatus | null = null;
  private reportedAt = Number.NEGATIVE_INFINITY;
  private requestedAt = Number.NEGATIVE_INFINITY;
  private nextPingId = 0;
  private burstLeft = CLOCK_BURST_SAMPLES;
  private cancelPing: (() => void) | null = null;
  private cancelTick: (() => void) | null = null;
  private disposed = false;

  constructor(options: GuestControllerOptions) {
    this.options = options;
    this.reconciler = Reconciler.forRoom(options, () => this.refresh(), true);
    this.ping();
    this.armTick();
  }

  get roomState(): RoomState | null {
    return this.state;
  }

  get roster(): Participant[] {
    return this.participants;
  }

  get queue(): QueueItem[] | null {
    return this.items;
  }

  get phase(): ParticipantPhase | null {
    return this.reported?.phase ?? null;
  }

  get position(): number {
    if (!this.state) return 0;
    return expectedPosition(this.state, this.clock.synced ? this.clock.hostNow(this.options.now()) : this.state.hostTime);
  }

  get link(): RoomLinkStatus {
    return this.linkStatus;
  }

  play(): void {
    if (this.state?.media) this.request({ type: 'playback', playing: true });
  }

  pause(): void {
    if (this.state?.media) this.request({ type: 'playback', playing: false });
  }

  confirm(): void {
    if (this.state?.stage === 'check' && this.readiness.confirm()) this.refresh();
  }

  enqueue(media: RoomMedia): boolean {
    return this.request({ type: 'enqueue', media });
  }

  dequeue(item: number): boolean {
    return this.request({ type: 'dequeue', item });
  }

  localChanged(local: LocalPlayback): void {
    this.local = local;
    this.reconciler.localChanged();
    this.refresh();
  }

  setAttached(attached: boolean): void {
    if (attached === this.attached) return;
    this.attached = attached;
    this.reconciler.setAttached(attached, this.local);
    this.refresh();
  }

  handleEvent(event: RoomEvent): void {
    if (this.disposed) return;
    if (event.type === 'pong') return this.acceptPong(event.pingId, event.hostTime);
    if (event.type === 'state') {
      if (event.state.seq <= this.lastSeq) return;
      this.lastSeq = event.state.seq;
      this.state = event.state;
      this.refresh();
    } else if (event.type === 'roster') this.participants = event.participants;
    else if (event.type === 'queue') this.items = event.items;
    else if (event.type === 'link' && event.status !== this.linkStatus) this.linkChanged(event.status);
    else return;
    this.options.onChange?.();
  }

  private linkChanged(status: RoomLinkStatus): void {
    this.linkStatus = status;
    if (status === 'connected') this.resetLink();
  }

  dispose(): void {
    this.disposed = true;
    this.reconciler.dispose();
    this.cancelPing?.();
    this.cancelTick?.();
    this.cancelPing = null;
    this.cancelTick = null;
  }

  // A held key must not exceed the host's message limit, which drops the guest.
  private request(message: RoomOutbound): boolean {
    const now = this.options.now();
    if (this.linkStatus !== 'connected' || now - this.requestedAt < GUEST_REQUEST_INTERVAL_MS) return false;
    this.requestedAt = now;
    this.options.transport.send(message);
    return true;
  }

  private refresh(): void {
    const { state, local } = this;
    if (this.disposed || !state) return;
    const status = this.readiness.forPlayback(state, local, this.reconciler.isSettled(state), this.attached);
    this.reconciler.run(state, local, {
      hostNow: this.clock.hostNow(this.options.now()),
      synced: this.clock.synced,
      ready: status.phase === 'ready'
    });
    this.report(status);
  }

  private report(status: GuestStatus): void {
    const now = this.options.now();
    const last = this.reported;
    const sinceLast = now - this.reportedAt;
    const changed = !last || last.epoch !== status.epoch || last.phase !== status.phase || last.confirmed !== status.confirmed;
    const transferChanged = last?.transfer?.peers !== status.transfer?.peers ||
      last?.transfer?.downloadMbps !== status.transfer?.downloadMbps;
    const progressed = (last?.progress !== status.progress || transferChanged) && sinceLast >= STATUS_PROGRESS_INTERVAL_MS;
    if (!changed && !progressed && sinceLast < STATUS_HEARTBEAT_MS) return;
    this.reported = status;
    this.reportedAt = now;
    this.options.transport.send({ type: 'status', status });
    if (changed) this.options.onChange?.();
  }

  private resetLink(): void {
    this.lastSeq = -1;
    this.reported = null;
    this.clock.reset();
    this.pings.clear();
    this.burstLeft = CLOCK_BURST_SAMPLES;
    this.cancelPing?.();
    this.ping();
  }

  private ping(): void {
    const sentAt = this.options.now();
    const pingId = this.nextPingId++;
    this.pings.set(pingId, sentAt);
    if (this.pings.size > MAX_PENDING_PINGS) this.pings.delete(this.pings.keys().next().value!);
    this.options.transport.send({ type: 'ping', pingId, sentAt });
    this.burstLeft = Math.max(0, this.burstLeft - 1);
    this.cancelPing = this.options.setTimer(
      () => this.ping(),
      this.burstLeft > 0 ? CLOCK_BURST_INTERVAL_MS : CLOCK_SAMPLE_INTERVAL_MS
    );
  }

  private acceptPong(pingId: number, hostTime: number): void {
    const sentAt = this.pings.get(pingId);
    if (sentAt === undefined) return;
    this.pings.delete(pingId);
    this.clock.addSample(sentAt, hostTime, this.options.now());
    this.refresh();
  }

  private armTick(): void {
    this.cancelTick = this.options.setTimer(() => {
      this.refresh();
      this.armTick();
    }, TICK_MS);
  }
}
