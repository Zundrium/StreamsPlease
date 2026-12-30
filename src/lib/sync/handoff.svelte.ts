import type { BackendCall } from '$lib/backend/command-contract';
import { isRecord } from '$lib/shared/guards';
import { WATCHED_PROGRESS_RATIO } from '$lib/library/resume';
import {
  cleanDisplayName,
  isPlaybackSpeed,
  MAX_POSITION_SECONDS,
  parseRoomMedia,
  type RoomMedia,
  type SetTimer
} from '$lib/room/protocol';
import { isSameEpisode } from '$lib/room/queue';
import type { DevicePlayback, LinkedDevice } from '$lib/sync/types';

export const HANDOFF_HEARTBEAT_MS = 15_000;
export const HANDOFF_SILENCE_MS = 45_000;
export const DEVICE_REFRESH_MS = 60_000;
export const JOIN_REQUEST_MS = 30_000;
export const ANSWER_RETRY_MS = 2_000;
const ANSWER_RETRIES = 2;
const JUMP_SECONDS = 3;

type Report = { playback: DevicePlayback; at: number };
type Signal = { playback: DevicePlayback | null; at: number };
export type DevicePresence = {
  state: 'online' | 'offline' | 'checking';
  playback: DevicePlayback | null;
};
export type JoinFailure = 'declined' | 'unreachable';
export type HandoffOptions = {
  call: BackendCall;
  room: () => number | null;
  onPause: () => void;
  onError: (message: string) => void;
  onReport: (device: string, playback: DevicePlayback | null) => void;
  onJoin: (device: LinkedDevice, invite: string) => void;
  onJoinFailed: (device: LinkedDevice, failure: JoinFailure) => void;
  setTimer?: SetTimer;
  now?: () => number;
};

export type HandoffOffer = {
  device: LinkedDevice;
  media: RoomMedia;
  playing: boolean;
  position: number;
  duration: number;
  room: boolean;
  roomName?: string;
};

const startTimer: SetTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

function isSeconds(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= MAX_POSITION_SECONDS;
}

export function parseDevicePlayback(value: unknown): DevicePlayback | null {
  if (!isRecord(value)) return null;
  const media = parseRoomMedia(value.media);
  const { playing, position, duration, speed, room, roomName } = value;
  if (!media || typeof playing !== 'boolean' || typeof room !== 'boolean' || !isSeconds(position) || !isSeconds(duration) || !isPlaybackSpeed(speed)) return null;
  if (roomName !== undefined && (typeof roomName !== 'string' || cleanDisplayName(roomName) !== roomName)) return null;
  return { media, playing, position, duration, speed, room, ...(roomName ? { roomName } : {}) };
}

export function canJoinRoom(offer: Pick<HandoffOffer, 'room' | 'roomName'>): boolean {
  return offer.room || Boolean(offer.roomName);
}

function positionAt({ playback, at }: Report, now: number): number {
  if (!playback.playing) return playback.position;
  const position = playback.position + (Math.max(0, now - at) / 1_000) * playback.speed;
  return Math.min(position, Math.max(playback.duration, playback.position));
}

export class DeviceHandoff {
  asking = $state.raw<LinkedDevice | null>(null);
  private cancelAsking: (() => void) | null = null;
  private devices = $state.raw<LinkedDevice[]>([]);
  private reports = $state.raw<Record<string, Report>>({});
  private signals = $state.raw<Record<string, Signal | null>>({});
  private now = $state(0);
  private readonly options: HandoffOptions;
  private readonly clock: () => number;
  private readonly setTimer: SetTimer;
  private readonly sending = new Set<string>();
  private readonly outdated = new Set<string>();
  private own: Report | null = null;
  private announced: Report | null = null;
  private readonly hidden = new Map<string, { media: RoomMedia; paused: boolean; position: number; room: boolean; roomName?: string }>();
  private closed = false;

  constructor(options: HandoffOptions) {
    this.options = options;
    this.clock = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? startTimer;
    this.now = this.clock();
  }

  get offers(): HandoffOffer[] {
    const offers = this.devices.flatMap((device) => {
      const report = this.reports[device.id];
      if (!report) return [];
      const playing = report.playback.playing && this.now - report.at < HANDOFF_SILENCE_MS;
      const { room, roomName } = report.playback;
      if (canJoinRoom(report.playback) && report.playback.playing && !playing) return [];
      const position = playing ? positionAt(report, this.now) : report.playback.position;
      if (!canJoinRoom(report.playback) && !playing && position > 0 && position >= report.playback.duration * WATCHED_PROGRESS_RATIO) return [];
      const label = roomName ? { roomName } : {};
      return [{ device, media: report.playback.media, playing, position, duration: report.playback.duration, room, ...label, at: report.at }];
    });
    offers.sort((left, right) => Number(right.playing) - Number(left.playing) || right.at - left.at);
    return offers.map(({ at: _at, ...offer }) => offer);
  }

  get offer(): HandoffOffer | null {
    const { offers } = this;
    return offers.find(({ device }) => device.id === this.asking?.id) ?? offers[0] ?? null;
  }

  presence(device: string): DevicePresence {
    const signal = this.signals[device];
    if (signal === null) return { state: 'offline', playback: null };
    if (!signal || this.now - signal.at > DEVICE_REFRESH_MS + HANDOFF_HEARTBEAT_MS) {
      return { state: 'checking', playback: null };
    }
    return { state: 'online', playback: signal.playback };
  }

  get onlineCount(): number {
    return this.devices.filter(({ id }) => this.presence(id).state === 'online').length;
  }

  tick = (): void => {
    this.now = this.clock();
  };

  connect(devices: LinkedDevice[]): void {
    const known = new Set(this.devices.map(({ id }) => id));
    this.devices = devices;
    if (!devices.some(({ id }) => id === this.asking?.id)) this.endAsking();
    this.reports = Object.fromEntries(devices.flatMap(({ id }) => this.reports[id] ? [[id, this.reports[id]]] : []));
    this.signals = Object.fromEntries(devices.flatMap(({ id }) => id in this.signals ? [[id, this.signals[id]]] : []));
    for (const id of this.hidden.keys()) if (!devices.some(device => device.id === id)) this.hidden.delete(id);
    for (const { id } of devices) if (!known.has(id)) void this.announce(id);
  }

  refresh = (): void => {
    this.tick();
    for (const { id } of this.devices) if (!this.sending.has(id)) void this.announce(id);
  };

  update(playback: DevicePlayback | null): void {
    const now = this.clock();
    this.own = playback && { playback, at: now };
    if (playback?.playing) this.hidePaused(playback.media);
    const last = this.announced;
    if (!playback && !last) return;
    const changed = !playback || !last || playback.playing !== last.playback.playing ||
      playback.roomName !== last.playback.roomName || playback.speed !== last.playback.speed ||
      playback.room !== last.playback.room || playback.media.magnet !== last.playback.media.magnet ||
      !isSameEpisode(playback.media, last.playback.media) ||
      Math.abs(playback.position - positionAt(last, now)) > JUMP_SECONDS;
    if (!changed && (!playback.playing || now - last.at < HANDOFF_HEARTBEAT_MS)) return;
    this.announced = this.own;
    for (const { id } of this.devices) if (changed || this.signals[id] !== null) void this.announce(id);
  }

  handleEvent(event: Record<string, unknown>): void {
    if (event.type === 'pause') this.options.onPause();
    if (event.type === 'joinAsked') void this.answer(event.device);
    if (event.type === 'joinAnswered') this.receiveAnswer(event.device, event.invite);
    if (event.type !== 'playing' || typeof event.device !== 'string') return;
    this.receive(event.device, event.playback);
  }

  take(device?: string): HandoffOffer | null {
    this.tick();
    const offer = device ? this.offers.find(offer => offer.device.id === device) : this.offer;
    if (!offer) return null;
    const wasPlaying = this.reports[offer.device.id].playback.playing;
    this.dismiss(offer.device.id);
    if (wasPlaying) {
      this.options.call('device_pause', { device: offer.device.id }).catch(() => {
        if (offer.playing) this.options.onError(`${offer.device.name} could not be paused. Pause it there.`);
      });
    }
    return offer;
  }

  async askToJoin(device: LinkedDevice): Promise<void> {
    if (this.asking?.id === device.id) return;
    this.endAsking();
    this.asking = device;
    this.cancelAsking = this.setTimer(() => this.failJoin(device, 'unreachable'), JOIN_REQUEST_MS);
    try {
      await this.options.call('device_join', { device: device.id });
    } catch {
      if (this.asking === device) this.failJoin(device, 'unreachable');
    }
  }

  cancelJoin(): void {
    this.endAsking();
  }

  // Linking the device was the consent, so it gets the pass without another question.
  private async answer(id: unknown): Promise<void> {
    const device = this.devices.find((known) => known.id === id);
    if (!device || this.closed) return;
    const room = this.options.room();
    const invite = room === null ? null : await this.options.call('room_pass').catch(() => null);
    const send = () => this.options.call('device_answer', { device: device.id, invite }).then(() => true, () => false);
    if (await send() || room === null) return;
    for (let retry = 0; retry < ANSWER_RETRIES; retry += 1) {
      await new Promise<void>((resolve) => this.setTimer(resolve, ANSWER_RETRY_MS));
      const waiting = !this.closed && this.options.room() === room && this.devices.some((known) => known.id === id);
      if (!waiting || await send()) return;
    }
  }

  private receiveAnswer(id: unknown, invite: unknown): void {
    const device = this.asking;
    if (!device || device.id !== id || this.closed) return;
    if (typeof invite !== 'string') return this.failJoin(device, 'declined');
    this.endAsking();
    this.options.onJoin(device, invite);
  }

  private failJoin(device: LinkedDevice, failure: JoinFailure): void {
    this.endAsking();
    this.options.onJoinFailed(device, failure);
  }

  private endAsking(): void {
    this.cancelAsking?.();
    this.cancelAsking = null;
    this.asking = null;
  }

  // Stays hidden until that device plays something else or starts this episode again.
  dismiss(device: string): void {
    if (this.asking?.id === device) this.endAsking();
    const report = this.reports[device];
    if (report) {
      const { media, playing, position, room, roomName } = report.playback;
      this.hidden.set(device, { media, paused: !playing, position, room, roomName });
    }
    this.forget(device);
  }

  private forget(device: string): void {
    const { [device]: _dismissed, ...reports } = this.reports;
    this.reports = reports;
  }

  dispose(): void {
    this.closed = true;
    this.endAsking();
  }

  private hidePaused(media: RoomMedia): void {
    for (const [device, { playback }] of Object.entries(this.reports)) {
      if (!playback.playing && !canJoinRoom(playback) && isSameEpisode(playback.media, media)) this.dismiss(device);
    }
  }

  private stillHidden(device: string, playback: DevicePlayback): boolean {
    const hidden = this.hidden.get(device);
    if (!hidden || hidden.roomName !== playback.roomName || hidden.room !== playback.room || !isSameEpisode(hidden.media, playback.media)) return false;
    const advanced = playback.position > hidden.position + JUMP_SECONDS;
    if (!hidden.room && hidden.paused && (playback.playing || advanced)) return false;
    hidden.paused = !playback.playing;
    hidden.position = playback.position;
    return true;
  }

  private receive(device: string, value: unknown): void {
    if (this.closed || !this.devices.some(({ id }) => id === device)) return;
    this.tick();
    const playback = parseDevicePlayback(value);
    if (!playback && value !== null) return;
    this.signals = { ...this.signals, [device]: { playback, at: this.now } };
    this.options.onReport(device, playback);
    if (playback && this.stillHidden(device, playback)) return;
    this.hidden.delete(device);
    if (!playback) {
      this.forget(device);
      return;
    }
    this.reports = { ...this.reports, [device]: { playback, at: this.now } };
  }

  private markUnreachable(device: string): void {
    if (this.closed || !this.devices.some(({ id }) => id === device)) return;
    this.signals = { ...this.signals, [device]: null };
    const report = this.reports[device];
    if (report && canJoinRoom(report.playback)) this.forget(device);
  }

  // One message per device at a time, so an older position never arrives after a newer one.
  private async announce(device: string): Promise<void> {
    this.outdated.add(device);
    if (this.sending.has(device)) return;
    this.sending.add(device);
    while (!this.closed && this.outdated.delete(device)) {
      await this.exchange(device);
    }
    this.sending.delete(device);
  }

  private async exchange(device: string): Promise<void> {
    const previous = this.signals[device];
    const playback = this.own && { ...this.own.playback, position: positionAt(this.own, this.clock()) };
    try {
      const reply = await this.options.call('device_playing', { device, playback });
      if (this.signals[device] === previous) this.receive(device, reply);
    } catch {
      if (this.signals[device] === previous) this.markUnreachable(device);
    }
  }
}
