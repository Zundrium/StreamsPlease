import { untrack } from 'svelte';
import { Generation } from '$lib/async/generation';
import { errorMessage } from '$lib/shared/errors';
import { localNow } from '$lib/room/clock';
import { newRoomName } from '$lib/room/name';
import { GuestController } from '$lib/room/guest-controller';
import { HostController, type OwnDevice } from '$lib/room/host-controller';
import { friendCodeFromInvite } from '$lib/social/codes';
import {
  DEFAULT_GUEST_NAME,
  roomMediaFrom,
  type Participant,
  type ParticipantPhase,
  type QueueItem,
  type RoomCloseReason,
  type RoomEvent,
  type RoomLinkStatus,
  type RoomMedia,
  type RoomRoute,
  type RoomState,
  type RoomTransport,
  type SetTimer
} from '$lib/room/protocol';
import { WatchQueue } from '$lib/room/queue';
import type { LocalPlayback, PlaybackPort } from '$lib/room/playback-plan';
import { createRoomTransport } from '$lib/room/transport';
import type { RoomHostResult, RoomJoinResult, RoomTarget } from '$lib/room/results';

export type RoomRole = 'solo' | 'connecting' | 'host' | 'guest';

export interface RoomSessionTransport extends RoomTransport {
  host(name: string, nearby?: boolean): Promise<RoomHostResult>;
  join(invite: RoomTarget, name: string): Promise<RoomJoinResult>;
  remove(id: number): Promise<void>;
  lock(locked: boolean): Promise<void>;
  leave(): Promise<void>;
}

export type RoomSessionOptions = {
  port: PlaybackPort;
  createTransport?: (
    onEvent: (event: RoomEvent) => void,
    onError: (reason: unknown) => void
  ) => RoomSessionTransport;
  resumeAt?: (media: RoomMedia) => number;
  onLeave?: (reason: RoomCloseReason | null) => void;
  keepOnHostLoss?: (media: RoomMedia) => boolean;
  now?: () => number;
  setTimer?: SetTimer;
};

const startTimer: SetTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

export class RoomSession {
  role = $state<RoomRole>('solo');
  automatic = $state(false);
  invite = $state('');
  hostName = $state('');
  selfId = $state(0);
  selfCode = $state('');
  selfPhase = $state<ParticipantPhase | null>(null);
  roomState = $state.raw<RoomState | null>(null);
  roster = $state.raw<Participant[]>([]);
  queue = $state.raw<QueueItem[] | null>([]);
  routes = $state.raw<Record<number, RoomRoute>>({});
  ownDevice = $state.raw<OwnDevice | null>(null);
  link = $state<RoomLinkStatus>('connected');
  wantsPlay = $state(false);
  locked = $state(false);
  closeReason = $state<RoomCloseReason | null>(null);
  error = $state('');
  closing: Promise<void> = Promise.resolve();

  private readonly port: PlaybackPort;
  private readonly resumeAt?: (media: RoomMedia) => number;
  private readonly onLeave: RoomSessionOptions['onLeave'];
  private readonly keepOnHostLoss: RoomSessionOptions['keepOnHostLoss'];
  private readonly transport: RoomSessionTransport;
  private readonly now: () => number;
  private readonly setTimer: SetTimer;
  private readonly attempts = new Generation();
  private readonly ownQueue = new WatchQueue();
  private hostController: HostController | null = null;
  private guestController: GuestController | null = null;
  private pending: RoomEvent[] = [];
  private readonly people = new Map<number, number>();
  private readonly connections = new Map<number, RoomRoute>();
  private attached = true;
  private remotePass = $state<string | null>('');
  private disposed = false;

  constructor(options: RoomSessionOptions) {
    this.port = options.port;
    this.resumeAt = options.resumeAt;
    this.onLeave = options.onLeave;
    this.keepOnHostLoss = options.keepOnHostLoss;
    this.now = options.now ?? localNow;
    this.setTimer = options.setTimer ?? startTimer;
    this.transport = (options.createTransport ?? createRoomTransport)(
      (event) => this.handleEvent(event),
      (reason) => this.handleSendError(reason)
    );
  }

  get generation(): number {
    return this.attempts.current;
  }

  get waitingLabel(): string {
    const self = this.role === 'host' ? 0 : this.selfId;
    const [first, ...others] = this.roster.filter((participant) => participant.blocking);
    if (!first || !this.roomState?.media) return '';
    const name = first.id === self ? 'you' : first.name;
    if (others.length === 0) return `Waiting for ${name}`;
    return `Waiting for ${name} and ${others.length} ${others.length === 1 ? 'other' : 'others'}`;
  }

  get position(): number {
    return this.controller?.position ?? 0;
  }

  get canPlayAnyway(): boolean {
    return this.role === 'host' &&
      (this.ownDevice?.blocking === true || this.roster.some((participant) => participant.blocking && !participant.host));
  }

  get idleHost(): boolean {
    return this.automatic && this.role === 'host' && !this.remote && this.roster.length === 1 && !this.ownDevice && !this.roomState?.media;
  }

  get inRoom(): boolean {
    return this.role === 'host' || this.role === 'guest';
  }

  get roleLabel(): string {
    if (this.role === 'host') return 'You’re hosting';
    if (this.role === 'guest') return this.selfId === 0 ? 'Your other device is hosting' : 'You’re a guest';
    return this.role === 'connecting' ? 'Connecting…' : 'No room open';
  }

  get peopleLabel(): string {
    if (!this.inRoom || !this.roster.length) return '';
    if (this.roster.length > 1) return `${this.roster.length} people`;
    return this.ownDevice || this.role === 'guest' ? 'Linked devices' : 'Just you';
  }

  get active(): boolean {
    return this.role === 'guest' || (this.role === 'host' && !this.idleHost);
  }

  host = async (name: string, automatic = false, nearby = false): Promise<boolean> => {
    if (this.disposed) return false;
    const attempt = this.connect();
    this.automatic = automatic;
    try {
      const label = newRoomName(name);
      const { invite } = await this.transport.host(label, nearby);
      if (!this.attempts.isCurrent(attempt)) return false;
      this.hostName = label;
      this.startHost(name, invite, automatic, nearby);
      return this.role === 'host';
    } catch (reason) {
      return this.fail(attempt, reason);
    }
  };

  private startHost(name: string, invite: string, automatic: boolean, nearby: boolean): void {
    const friendCode = friendCodeFromInvite(invite);
    if (!friendCode && !(nearby && invite === '')) throw new Error('The host returned an invalid room code.');
    this.invite = invite;
    this.hostController = new HostController({
      ...this.controllerOptions(), name, friendCode, automatic,
      queue: this.ownQueue, resumeAt: this.resumeAt
    });
    this.hostController.setAttached(this.attached);
    this.enter('host');
  }

  // onConnected runs before the first room state can load a video, so it can still leave.
  join = async (invite: RoomTarget, name: string, onConnected?: () => void): Promise<boolean> => {
    if (this.disposed) return false;
    const attempt = this.connect();
    try {
      const joined = await this.transport.join(typeof invite === 'string' ? invite.trim() : invite, name);
      if (this.attempts.isCurrent(attempt)) onConnected?.();
      if (!this.attempts.isCurrent(attempt)) return false;
      this.startGuest(joined);
      return this.role === 'guest';
    } catch (reason) {
      return this.fail(attempt, reason);
    }
  };

  private startGuest({ selfId, hostName, friendCode }: RoomJoinResult): void {
    this.selfId = selfId;
    this.selfCode = friendCode ?? '';
    this.hostName = hostName;
    const controller = new GuestController(this.controllerOptions());
    controller.setAttached(this.attached && !this.remote);
    this.guestController = controller;
    this.enter('guest');
  }

  leave = async (): Promise<void> => {
    this.exit();
    this.closeReason = null;
    this.error = '';
    this.closing = this.transport.leave().catch(() => undefined);
    await this.closing;
  };

  dispose = (): void => {
    void this.leave();
    this.disposed = true;
  };

  adopt = (media: RoomMedia, local: LocalPlayback, speed: number): void => {
    const shared = this.shareable(media);
    if (shared) this.drive(() => this.hostController?.adopt(shared, local, speed));
  };

  load = (media: RoomMedia, startAt: number): boolean => {
    const shared = this.shareable(media);
    if (shared) this.drive(() => this.hostController?.load(shared, startAt));
    return shared !== null;
  };

  enqueue = (media: RoomMedia): boolean => {
    const shared = this.shareable(media);
    if (!shared) return false;
    return untrack(() => this.controller
      ? this.controller.enqueue(shared)
      : this.changeOwnQueue(this.ownQueue.add(shared, 0, DEFAULT_GUEST_NAME)));
  };

  dequeue = (id: number): boolean => untrack(() => this.controller
    ? this.controller.dequeue(id)
    : this.changeOwnQueue(this.ownQueue.remove(id)));

  takeQueued = (id: number): RoomMedia | undefined => {
    const media = this.ownQueue.find(id);
    if (media) this.dequeue(id);
    return media;
  };

  playQueued = (id: number): void => this.drive(() => this.hostController?.playQueued(id));

  play = (): void => this.drive(() => this.controller?.play());

  pause = (): void => this.drive(() => this.controller?.pause());

  seek = (target: number): void => this.drive(() => this.hostController?.seek(target));

  setSpeed = (speed: number): void => this.drive(() => this.hostController?.setSpeed(speed));

  stop = (): void => this.drive(() => this.hostController?.stop());

  confirm = (): void => this.drive(() => this.controller?.confirm());

  playAnyway = (): void => this.drive(() => this.hostController?.playAnyway());

  remove = (id: number): Promise<void> => this.command(() => this.transport.remove(id));

  setLocked = (locked: boolean): Promise<void> => {
    const previous = this.locked;
    if (this.role === 'host') this.locked = locked;
    return this.command(
      () => this.transport.lock(locked),
      () => (this.locked = previous)
    );
  };

  dismissNotice = (): void => {
    this.closeReason = null;
    this.error = '';
  };

  localChanged = (local: LocalPlayback): void =>
    this.drive(() => this.controller?.localChanged(local));

  setAttached = (attached: boolean): void => {
    this.attached = attached;
    this.drive(() => this.controller?.setAttached(attached && !this.remote));
  };

  get remote(): boolean {
    return this.remotePass !== '';
  }

  async useRemote(pass: string | null): Promise<void> {
    if (!this.controller || (pass === null ? this.role !== 'host' : !friendCodeFromInvite(pass))) return;
    this.remotePass = pass;
    this.hostController?.setRemote(true);
    this.guestController?.setAttached(false);
    await this.port.stop();
  }

  watchHere = (): void => {
    this.remotePass = '';
    this.hostController?.setRemote(false);
    this.guestController?.setAttached(this.attached);
  };

  async reconnectRemote(name: string): Promise<boolean> {
    const pass = this.remotePass;
    const attempt = this.generation;
    await this.closing;
    if (!pass || this.role !== 'solo' || this.generation !== attempt) return false;
    return this.join(pass, name, () => (this.remotePass = pass));
  }

  private get controller(): HostController | GuestController | null {
    return this.hostController ?? this.guestController;
  }

  private changeOwnQueue(changed: boolean): boolean {
    this.queue = this.ownQueue.items;
    return changed;
  }

  private async command(run: () => Promise<void>, undo?: () => void): Promise<void> {
    if (this.role !== 'host') return;
    const attempt = this.attempts.current;
    try {
      await run();
    } catch (reason) {
      if (!this.attempts.isCurrent(attempt)) return;
      undo?.();
      this.error = errorMessage(reason);
    }
  }

  // Port calls read app state, so they must not become dependencies of the caller's effect.
  private drive(run: () => void): void {
    untrack(run);
  }

  private controllerOptions() {
    return {
      transport: this.transport,
      port: this.port,
      now: this.now,
      setTimer: this.setTimer,
      onChange: () => this.sync()
    };
  }

  private connect(): number {
    this.exit();
    this.closeReason = null;
    this.error = '';
    this.role = 'connecting';
    return this.attempts.current;
  }

  private enter(role: 'host' | 'guest'): void {
    this.role = role;
    const pending = this.pending;
    this.pending = [];
    for (const event of pending) this.dispatch(event);
    this.sync();
  }

  private fail(attempt: number, reason: unknown): false {
    if (this.attempts.isCurrent(attempt)) {
      this.exit();
      this.closing = this.transport.leave().catch(() => undefined);
      this.error = errorMessage(reason);
    }
    return false;
  }

  private exit(reason: RoomCloseReason | null = null): void {
    const following = this.guestController !== null;
    const followed = this.guestController?.roomState ?? null;
    const media = followed?.media;
    const keep = reason === 'hostLost' && media && untrack(() => this.keepOnHostLoss?.(media));
    this.attempts.next();
    if (reason !== 'hostLost') this.remotePass = '';
    this.clearControllers();
    this.clearRoom();
    if (followed?.media) this.release(followed.speed, !keep);
    if (following && !keep) this.drive(() => this.onLeave?.(reason));
  }

  private clearControllers(): void {
    this.hostController?.dispose();
    this.guestController?.dispose();
    this.hostController = null;
    this.guestController = null;
    this.pending = [];
    this.role = 'solo';
    this.automatic = false;
    this.invite = '';
    this.hostName = '';
    this.selfId = 0;
    this.selfCode = '';
    this.selfPhase = null;
  }

  private clearRoom(): void {
    this.roomState = null;
    this.roster = [];
    this.queue = this.ownQueue.items;
    this.ownDevice = null;
    this.people.clear();
    this.connections.clear();
    this.routes = {};
    this.link = 'connected';
    this.wantsPlay = false;
    this.locked = false;
  }

  private release(speed: number, pause: boolean): void {
    this.drive(() => {
      if (pause) void this.port.setPaused(true).catch(() => undefined);
      void this.port.setSpeed(speed).catch(() => undefined);
    });
  }

  private shareable(media: RoomMedia): RoomMedia | null {
    const shared = roomMediaFrom(media);
    this.error = shared ? '' : 'This episode cannot be shared with the room.';
    return shared;
  }

  private syncState(controller: HostController | GuestController): void {
    this.roomState = controller.roomState;
    this.roster = controller.roster;
    this.selfPhase = controller.phase;
  }

  private sync(): void {
    const { hostController: host, guestController: guest } = this;
    if (host) {
      this.syncState(host);
      this.ownDevice = host.ownDevice;
      this.queue = host.queue;
      this.wantsPlay = host.wantsPlay;
    } else if (guest) {
      this.syncState(guest);
      this.queue = guest.queue;
      this.link = guest.link;
      this.wantsPlay = guest.roomState?.wantsPlay ?? false;
    }
  }

  private handleEvent(event: RoomEvent): void {
    if (this.disposed) return;
    if (this.role === 'connecting') this.pending.push(event);
    else if (this.role !== 'solo') this.dispatch(event);
  }

  private showRoutes(): void {
    const routes: Record<number, RoomRoute> = {};
    for (const [id, route] of this.connections) {
      const person = this.people.get(id) ?? id;
      if (this.role === 'host' && person === 0) continue;
      if (routes[person] !== 'relay') routes[person] = route;
    }
    this.routes = routes;
  }

  private handleSendError(reason: unknown): void {
    if (this.hostController || this.guestController) this.error = errorMessage(reason);
  }

  private dispatch(event: RoomEvent): void {
    if (event.type === 'closed') return this.closed(event.reason);
    if (event.type === 'route') {
      this.connections.set(event.id, event.route);
      return this.showRoutes();
    }
    if (event.type === 'inviteChanged') {
      this.invite = event.invite;
      return;
    }
    this.forward(event);
  }

  private closed(reason: RoomCloseReason): void {
    this.exit(reason);
    this.closeReason = reason;
    this.closing = this.transport.leave().catch(() => undefined);
  }

  private forward(event: RoomEvent): void {
    if (event.type === 'peerPlayback' && event.playing && !this.attached && !this.remote) return;
    if (event.type === 'peerJoined') this.people.set(event.id, event.person);
    if (event.type === 'peerLeft') {
      this.connections.delete(event.id);
      this.showRoutes();
    }
    this.drive(() => this.controller?.handleEvent(event));
  }
}
