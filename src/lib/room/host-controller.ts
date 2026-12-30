import {
  END_OF_FILE_SECONDS,
  JOIN_SETTLE_MS,
  INITIAL_ROOM_STATE,
  PEER_SILENCE_MS,
  READY_SETTLE_MS,
  START_LEAD_MS,
  STATE_HEARTBEAT_PAUSED_MS,
  STATE_HEARTBEAT_PLAYING_MS,
  TICK_MS,
  clampPosition,
  cleanDisplayName,
  isPlaybackSpeed,
  type GuestStatus,
  type Participant,
  type ParticipantPhase,
  type PeerLeftReason,
  type QueueItem,
  type RoomEvent,
  type RoomMedia,
  type RoomState,
  type RoomTransport,
  type SetTimer
} from '$lib/room/protocol';
import { HostBroadcasts } from '$lib/room/host-broadcasts';
import { WatchQueue, isSameEpisode } from '$lib/room/queue';
import { ReadinessTracker, isLargeFile } from '$lib/room/readiness';
import {
  IDLE_PLAYBACK,
  expectedPosition,
  extrapolatedPosition,
  type LocalPlayback,
  type PlaybackPort
} from '$lib/room/playback-plan';
import { Reconciler } from '$lib/room/reconcile';
import { isTorrentLink } from '$lib/torrent/media';

export type HostControllerOptions = {
  transport: RoomTransport;
  port: PlaybackPort;
  now: () => number;
  setTimer: SetTimer;
  name: string;
  friendCode?: string;
  automatic?: boolean;
  queue?: WatchQueue;
  resumeAt?: (media: RoomMedia) => number;
  onChange?: () => void;
};

type Guest = {
  id: number;
  person: number;
  name: string;
  friendCode?: string;
  status: GuestStatus | null;
  readySince: number | null;
  bypassed: boolean;
};
type Intent = 'play' | 'pause';

const HOST_PERSON = 0;

export type OwnDevice = { friendCode?: string; blocking: boolean };

export class HostController {
  private readonly options: HostControllerOptions;
  private readonly name: string;
  private readonly reconciler: Reconciler;
  private readonly readiness = new ReadinessTracker();
  private readonly broadcasts: HostBroadcasts;
  private readonly watchQueue: WatchQueue;
  private readonly guests = new Map<number, Guest>();
  private readonly settled = new Set<number>([HOST_PERSON]);
  private readonly friendCodes = new Map<number, string>();
  private state: RoomState = { ...INITIAL_ROOM_STATE };
  private local: LocalPlayback = IDLE_PLAYBACK;
  private self: GuestStatus = { epoch: 0, phase: 'idle', progress: null, confirmed: false };
  private intent: Intent = 'pause';
  private participants: Participant[] = [];
  private rosterKey = '';
  private changeKey = '';
  private clearSince: number | null = null;
  private cancelSettle: (() => void) | null = null;
  private cancelTick: (() => void) | null = null;
  private cancelRelease: (() => void) | null = null;
  private attached = true;
  private remote = false;
  private disposed = false;

  constructor(options: HostControllerOptions) {
    this.options = options;
    this.name = cleanDisplayName(options.name);
    this.watchQueue = options.queue ?? new WatchQueue();
    this.watchQueue.claim(this.name);
    this.reconciler = Reconciler.forRoom(options, () => this.refresh(), false);
    this.broadcasts = new HostBroadcasts(options, this);
    this.state = { ...this.state, hostTime: options.now() };
    if (this.queue.length) this.broadcasts.queue.request();
    this.refresh();
  }

  get roomState(): RoomState {
    return this.state;
  }

  get roster(): Participant[] {
    return this.participants;
  }

  get queue(): QueueItem[] {
    return this.watchQueue.items;
  }

  get waitingFor(): Participant[] {
    return this.participants.filter((participant) => participant.blocking);
  }

  get phase(): ParticipantPhase {
    return this.self.phase;
  }

  get position(): number {
    return this.playhead();
  }

  get ownDevice(): OwnDevice | null {
    const devices = this.connectedDevices(HOST_PERSON);
    if (!devices.length) return null;
    const friendCode = devices.find((device) => device.friendCode)?.friendCode;
    return { ...(friendCode ? { friendCode } : {}), blocking: devices.some((device) => this.guestBlocks(device)) };
  }

  get wantsPlay(): boolean {
    return this.intent === 'play';
  }

  adopt(media: RoomMedia, local: LocalPlayback, speed: number): void {
    this.local = local;
    this.intent = local.paused ? 'pause' : 'play';
    this.commitMedia(media, {
      stage: 'started',
      playing: local.phase === 'ready' && !local.paused,
      position: clampPosition(local.position, local.duration),
      speed: isPlaybackSpeed(speed) ? speed : 1
    });
    this.reconciler.adopt(this.state);
    this.refresh();
  }

  load(media: RoomMedia, startAt: number): void {
    for (const guest of this.guests.values()) {
      guest.bypassed = false;
      this.settled.add(guest.id);
    }
    this.intent = 'play';
    this.commitMedia(media, { stage: 'preparing', playing: false, position: clampPosition(startAt) });
    this.refresh();
  }

  private commitMedia(media: RoomMedia, playback: Pick<RoomState, 'stage' | 'playing' | 'position'> & { speed?: number }): void {
    this.commit({
      epoch: this.state.epoch + 1,
      mediaSeq: this.state.mediaSeq + 1,
      media,
      ...playback
    });
    this.changeQueue(this.watchQueue.removeEpisode(media));
  }

  enqueue(media: RoomMedia): boolean {
    return this.addToQueue(media, 0, this.name);
  }

  dequeue(id: number): boolean {
    return this.changeQueue(this.watchQueue.remove(id));
  }

  playQueued(id = this.queue[0]?.id): boolean {
    const media = this.watchQueue.find(id);
    if (media) this.load(media, this.options.resumeAt?.(media) ?? 0);
    return media !== undefined;
  }

  private addToQueue(media: RoomMedia, addedBy: number, name: string): boolean {
    if (this.state.media && isSameEpisode(this.state.media, media)) return false;
    return this.changeQueue(this.watchQueue.add(media, addedBy, name));
  }

  private startSharedLink(media: RoomMedia): void {
    const idle = !this.state.media && !this.local.loaded && this.local.phase === 'idle';
    if (idle && isTorrentLink(media)) this.playQueued(this.queue.at(-1)?.id);
  }

  private changeQueue(changed: boolean): boolean {
    if (changed) {
      this.broadcasts.queue.request();
      this.options.onChange?.();
    }
    return changed;
  }

  play(): void {
    if (!this.state.media) return;
    this.intent = 'play';
    this.refresh();
  }

  pause(): void {
    this.intent = 'pause';
    if (this.state.playing) this.commit({ playing: false, position: this.playhead() });
    this.refresh();
  }

  seek(target: number): void {
    if (!this.state.media) return;
    this.commit({
      epoch: this.state.epoch + 1,
      stage: this.state.stage === 'started' ? 'started' : 'preparing',
      playing: false,
      position: clampPosition(target, this.local.duration)
    });
    this.refresh();
  }

  setSpeed(speed: number): void {
    if (!isPlaybackSpeed(speed) || speed === this.state.speed) return;
    const hostTime = Math.max(this.options.now(), this.state.playing ? this.state.hostTime : 0);
    this.commit({ position: this.playhead(), hostTime, speed });
    this.refresh();
  }

  stop(): void {
    if (!this.state.media) return;
    this.intent = 'pause';
    this.commit({
      epoch: this.state.epoch + 1,
      mediaSeq: this.state.mediaSeq + 1,
      media: null,
      stage: 'started',
      playing: false,
      position: 0
    });
    this.refresh();
  }

  confirm(): void {
    if (this.state.stage === 'check' && this.readiness.confirm()) this.refresh();
  }

  playAnyway(): void {
    if (this.state.stage === 'check') this.readiness.confirm();
    for (const guest of this.guests.values()) {
      if (this.guestBlocks(guest)) guest.bypassed = true;
    }
    this.refresh();
  }

  setAttached(attached: boolean): void {
    if (attached === this.attached) return;
    this.attached = attached;
    this.refresh();
  }

  setRemote(remote: boolean): void {
    if (this.remote === remote) return;
    if (this.state.playing) this.commit({ position: this.playhead() });
    this.remote = remote;
    this.reconciler.release();
    this.local = IDLE_PLAYBACK;
    for (const device of this.connectedDevices(HOST_PERSON)) this.settled.add(device.id);
    this.refresh();
  }

  localChanged(local: LocalPlayback): void {
    if (this.remote) return;
    this.local = local;
    this.reconciler.localChanged();
    if (this.state.media || this.reconciler.hasMedia) this.refresh();
  }

  handleEvent(event: RoomEvent): void {
    if (this.disposed) return;
    switch (event.type) {
      case 'peerJoined': return this.joined(event);
      case 'peerLeft': return this.departed(event.id, event.reason);
      case 'peerStatus': return this.statusChanged(event.id, event.status);
      case 'peerPlayback': return this.playbackRequested(event.id, event.playing);
      case 'peerEnqueue': return this.enqueueRequested(event.id, event.media);
      case 'peerDequeue': return this.dequeueRequested(event.id, event.item);
      case 'peerPing': return this.pong(event.id, event.pingId, event.sentAt);
    }
  }

  private joined(event: Extract<RoomEvent, { type: 'peerJoined' }>): void {
    this.cancelRelease?.();
    this.cancelRelease = null;
    this.admit(event);
    this.refresh();
  }

  private departed(id: number, reason: PeerLeftReason): void {
    if (!this.guests.delete(id)) return;
    if (reason !== 'lost') this.settled.delete(id);
    if (!this.guests.size && this.state.media && (this.options.automatic || this.remote)) {
      if (reason === 'lost') this.waitForReturn();
      else if (!this.remote) return this.releasePlayback();
    }
    this.refresh();
  }

  private waitForReturn(): void {
    this.cancelRelease = this.options.setTimer(() => {
      this.cancelRelease = null;
      if (this.remote) this.refresh();
      else if (this.options.automatic) this.releasePlayback();
    }, PEER_SILENCE_MS * 2);
  }

  private statusChanged(id: number, status: GuestStatus): void {
    const guest = this.guests.get(id);
    if (!guest) return;
    guest.status = status;
    this.trackSettling(guest);
    if (this.reportsReady(guest) && !this.guestHolds(guest)) guest.bypassed = false;
    this.refresh();
  }

  private playbackRequested(id: number, playing: boolean): void {
    if (!this.guests.has(id)) return;
    if (playing) this.play();
    else this.pause();
  }

  private enqueueRequested(id: number, media: RoomMedia): void {
    const guest = this.guests.get(id);
    if (guest && this.addToQueue(media, guest.person, guest.name)) this.startSharedLink(media);
  }

  private dequeueRequested(id: number, item: number): void {
    const guest = this.guests.get(id);
    if (guest) this.changeQueue(this.watchQueue.remove(item, guest.person));
  }

  private pong(id: number, pingId: number, sentAt: number): void {
    this.options.transport.send({ type: 'pong', id, pingId, sentAt, hostTime: this.options.now() });
  }

  dispose(): void {
    this.disposed = true;
    this.reconciler.dispose();
    this.broadcasts.cancel();
    this.clearSettle();
    this.cancelTick?.();
    this.cancelTick = null;
    this.cancelRelease?.();
  }

  private releasePlayback(): void {
    this.cancelRelease = null;
    this.reconciler.release();
    this.stop();
    this.refresh();
  }

  private refresh(): void {
    if (this.disposed) return;
    const { state, local } = this;
    this.self = this.readiness.forPlayback(state, local, this.reconciler.isSettled(state), !this.remote);
    if (this.detectEndOfFile() && this.playQueued()) return;
    this.gate();
    if (this.state.wantsPlay !== this.wantsPlay) this.commit({});
    const clock = { hostNow: this.options.now(), synced: true, ready: this.self.phase === 'ready' };
    if (!this.remote) this.reconciler.run(this.state, local, clock);
    this.publishRoster();
    this.armTick();
    this.notify();
  }

  private notify(): void {
    const key = `${this.state.seq}:${this.intent}:${this.self.phase}:${this.rosterKey}:${JSON.stringify(this.ownDevice)}`;
    if (key === this.changeKey) return;
    this.changeKey = key;
    this.options.onChange?.();
  }

  private commit(patch: Partial<RoomState>): void {
    this.state = {
      ...this.state, hostTime: this.options.now(), ...patch,
      wantsPlay: this.wantsPlay, seq: this.state.seq + 1
    };
    this.broadcasts.state.request();
  }

  private playhead(): number {
    const { state, local } = this;
    const now = this.options.now();
    if (!state.playing) return state.position;
    if (!local.loaded || now < state.hostTime) return expectedPosition(state, now);
    return extrapolatedPosition(local, now, state.speed);
  }

  private admit({ id, person, name, friendCode }: Extract<RoomEvent, { type: 'peerJoined' }>): void {
    for (const [other, code] of this.friendCodes) {
      if (other !== person && code === friendCode) this.friendCodes.delete(other);
    }
    if (friendCode && person !== HOST_PERSON && !this.friendCodes.has(person)) this.friendCodes.set(person, friendCode);
    if ((this.remote && person === HOST_PERSON) || !this.devicesOf(person).some((device) => device.id !== id)) this.settled.add(id);
    this.guests.set(id, { id, person, name, friendCode, status: null, readySince: null, bypassed: false });
  }

  // A second device often stalls once more when it jumps to the live position.
  private trackSettling(guest: Guest): void {
    const now = this.options.now();
    guest.readySince = this.reportsReady(guest) ? guest.readySince ?? now : null;
    if (guest.readySince !== null && now - guest.readySince >= JOIN_SETTLE_MS) this.settled.add(guest.id);
  }

  private connectedDevices(person: number): Guest[] {
    return [...this.guests.values()].filter((guest) => guest.person === person);
  }

  private devicesOf(person: number): Guest[] {
    const connected = this.connectedDevices(person);
    return person === HOST_PERSON ? [this.hostDevice, ...connected] : connected;
  }

  private get hostDevice(): Guest {
    return { id: HOST_PERSON, person: HOST_PERSON, name: this.name, status: this.self, readySince: null, bypassed: false };
  }

  private hasConfirmed(person: number): boolean {
    return this.devicesOf(person).some(({ status }) => status?.epoch === this.state.epoch && status.confirmed);
  }

  private isWatching({ id, status }: Guest): boolean {
    return this.settled.has(id) && status !== null && status.phase !== 'away' && status.phase !== 'error';
  }

  private hasStandIn(guest: Guest): boolean {
    return (guest.status?.phase === 'away' || !this.settled.has(guest.id)) &&
      this.devicesOf(guest.person).some((other) => other !== guest && this.isWatching(other));
  }

  private reportsReady(guest: Guest): boolean {
    return guest.status?.epoch === this.state.epoch && guest.status.phase === 'ready';
  }

  private guestBlocks(guest: Guest): boolean {
    return this.state.media !== null && !guest.bypassed && this.guestHolds(guest);
  }

  private guestHolds(guest: Guest): boolean {
    const { status } = guest;
    if (status?.phase === 'error' && status.epoch === this.state.epoch) return false;
    if (this.hasStandIn(guest)) return false;
    if (this.state.stage === 'check') return !this.reportsReady(guest) || !this.hasConfirmed(guest.person);
    return !this.reportsReady(guest) && status?.phase !== 'away';
  }

  private blocks(device: Guest): boolean {
    return device.id === HOST_PERSON ? this.hostBlocks() : this.guestBlocks(device);
  }

  private slowest(devices: Guest[]): Guest {
    const blocking = devices.filter((device) => this.blocks(device));
    return blocking.find((device) => !this.reportsReady(device)) ?? blocking[0]
      ?? devices.find((device) => this.isWatching(device)) ?? devices[0];
  }

  private hostBlocks(): boolean {
    if (!this.state.media) return false;
    if (this.remote) {
      if (!this.guests.size) return !this.cancelRelease || !this.state.playing;
      return this.state.stage === 'check' && !this.hasConfirmed(HOST_PERSON);
    }
    return this.self.phase !== 'ready' || (this.state.stage === 'check' && !(this.hasConfirmed(HOST_PERSON) && this.attached));
  }

  private detectEndOfFile(): boolean {
    const { state, local } = this;
    if (!state.playing || !local.paused || local.duration <= 0) return false;
    if (this.options.now() < state.hostTime || !this.reconciler.isSettled(state)) return false;
    if (local.position < local.duration - END_OF_FILE_SECONDS) return false;
    this.intent = 'pause';
    this.commit({ playing: false, position: clampPosition(local.position, local.duration) });
    return true;
  }

  private gate(): void {
    const now = this.options.now();
    const blocked = this.hostBlocks() || [...this.guests.values()].some((guest) => this.guestBlocks(guest));
    if (blocked || !this.state.media) return this.holdPlayback();
    if (this.state.stage === 'preparing' && isLargeFile(this.local.fileBytes)) {
      this.commit({ stage: 'check' });
      return;
    }
    if (this.state.stage === 'check') this.intent = 'play';
    this.clearSince ??= now;
    if (this.state.playing || this.intent !== 'play') return;
    this.settle(now, this.clearSince + READY_SETTLE_MS - now);
  }

  private holdPlayback(): void {
    this.clearSince = null;
    this.clearSettle();
    if (this.state.playing) this.commit({ playing: false, position: this.playhead() });
  }

  private settle(now: number, wait: number): void {
    if (wait <= 0) return this.startPlayback(now);
    if (this.cancelSettle) return;
    this.cancelSettle = this.options.setTimer(() => {
      this.cancelSettle = null;
      this.refresh();
    }, wait);
  }

  private startPlayback(now: number): void {
    this.clearSettle();
    this.commit({
      stage: 'started',
      playing: true,
      position: this.remote ? this.state.position : clampPosition(this.local.position, this.local.duration),
      hostTime: now + START_LEAD_MS
    });
  }

  private clearSettle(): void {
    this.cancelSettle?.();
    this.cancelSettle = null;
  }

  private visibleStatus(devices: Guest[]): Pick<Participant, 'phase' | 'progress'> {
    const { status } = this.slowest(devices);
    if (status && (status.epoch === this.state.epoch || status.phase === 'away')) {
      return { phase: status.phase, progress: status.progress };
    }
    return { phase: this.state.media ? 'loading' : 'idle', progress: null };
  }

  private participant(person: number): Participant {
    const host = person === HOST_PERSON;
    const devices = this.devicesOf(person);
    const friendCode = host ? this.options.friendCode : this.friendCodes.get(person);
    return {
      id: person,
      name: devices[0].name,
      ...(friendCode ? { friendCode } : {}),
      host,
      ...this.visibleStatus(devices),
      confirmed: this.hasConfirmed(person),
      blocking: devices.some((device) => this.blocks(device))
    };
  }

  private publishRoster(): void {
    const people = new Set([HOST_PERSON, ...[...this.guests.values()].map((guest) => guest.person)]);
    const participants = [...people].map((person) => this.participant(person));
    const key = JSON.stringify(participants);
    if (key === this.rosterKey) return;
    this.rosterKey = key;
    this.participants = participants;
    this.broadcasts.roster.request();
  }

  private armTick(): void {
    if (this.cancelTick || (!this.state.media && !this.guests.size && !this.reconciler.hasMedia)) return;
    this.cancelTick = this.options.setTimer(() => {
      this.cancelTick = null;
      this.heartbeat();
      this.refresh();
    }, TICK_MS);
  }

  private heartbeat(): void {
    const { state, local } = this;
    if (!state.media && !this.guests.size) return;
    const idle = this.options.now() - this.broadcasts.state.lastSentAt;
    if (!state.playing) {
      if (idle >= STATE_HEARTBEAT_PAUSED_MS) this.broadcasts.state.request();
      return;
    }
    if (idle < STATE_HEARTBEAT_PLAYING_MS || this.options.now() < state.hostTime) return;
    if (this.remote || (local.phase === 'ready' && !local.paused)) this.commit({ position: this.playhead() });
    else this.broadcasts.state.request();
  }
}
