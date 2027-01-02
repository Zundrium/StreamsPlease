import type { BackendCall } from '$lib/backend/command-contract';
import { isRecord } from '$lib/shared/guards';
import { cleanProfileName } from '$lib/library/local-storage';
import { MAIN_PROFILE } from '$lib/library/profile-types';
import { WATCHED_PROGRESS_RATIO } from '$lib/library/resume';
import { errorMessage } from '$lib/shared/errors';
import {
  cleanDisplayName,
  isPlaybackSpeed,
  MAX_POSITION_SECONDS,
  parseRoomMedia,
  type RoomMedia,
  type SetTimer
} from '$lib/room/protocol';
import { isSameEpisode } from '$lib/room/queue';
import type { DevicePlayback, DeviceProfile, LinkedDevice } from '$lib/sync/types';

export const HANDOFF_HEARTBEAT_MS = 15_000;
export const HANDOFF_SILENCE_MS = 45_000;
export const DEVICE_REFRESH_MS = 60_000;
export const JOIN_REQUEST_MS = 30_000;
export const ANSWER_RETRY_MS = 2_000;
const ANSWER_RETRIES = 2;
const JUMP_SECONDS = 3;

type Moment = { playback: DevicePlayback; at: number };
type Report = Moment & { profile: DeviceProfile };
type Signal = { playback: DevicePlayback | null; profile: DeviceProfile; at: number };
export type DevicePresence = {
  state: 'online' | 'offline' | 'checking';
  playback: DevicePlayback | null;
  profile?: DeviceProfile;
};
export type JoinFailure = 'declined' | 'unreachable' | 'outdated';
export type HandoffOptions = {
  call: BackendCall;
  room: () => number | null;
  profile: () => DeviceProfile;
  onInvite: () => void;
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
  profile?: DeviceProfile;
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

export function parseDeviceProfile(value: unknown): DeviceProfile | null {
  if (value === undefined || value === null) return { id: MAIN_PROFILE, name: '' };
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  const { id, name } = value;
  return (id === MAIN_PROFILE || /^[0-9a-f]{32}$/.test(id)) && cleanProfileName(name) === name ? { id, name } : null;
}

export function continueLabel(offer: Pick<HandoffOffer, 'room' | 'roomName' | 'playing' | 'profile' | 'device'>): string {
  if (offer.profile) return `Join ${offer.profile.name || offer.device.name}`;
  if (canJoinRoom(offer)) return 'Join here too';
  return offer.playing ? 'Continue here' : 'Open paused';
}

export function canJoinRoom(offer: Pick<HandoffOffer, 'room' | 'roomName'>): boolean {
  return offer.room || Boolean(offer.roomName);
}

function positionAt({ playback, at }: Moment, now: number): number {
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
  private own: Moment | null = null;
  private announced: Moment | null = null;
  private announcedAs: DeviceProfile;
  private askedAs = '';
  private readonly hidden = new Map<string, { media: RoomMedia; paused: boolean; position: number; room: boolean; roomName?: string }>();
  private closed = false;

  constructor(options: HandoffOptions) {
    this.options = options;
    this.clock = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? startTimer;
    this.now = this.clock();
    this.announcedAs = this.profile;
  }

  get profile(): DeviceProfile {
    const { id, name } = this.options.profile();
    return { id, name };
  }

  get offers(): HandoffOffer[] {
    const offers = this.devices.flatMap((device) => {
      const report = this.reports[device.id];
      const offer = report && this.offerFrom(device, report);
      return offer && !this.sharesRoom(offer) ? [{ ...offer, at: report.at }] : [];
    });
    offers.sort((left, right) => Number(Boolean(left.profile)) - Number(Boolean(right.profile)) ||
      Number(right.playing) - Number(left.playing) || right.at - left.at);
    return offers.map(({ at: _at, ...offer }) => offer);
  }

  private offerFrom(device: LinkedDevice, report: Report): HandoffOffer | null {
    const { media, duration, room, roomName } = report.playback;
    const other = this.other(report.profile);
    const joinable = canJoinRoom(report.playback);
    const playing = report.playback.playing && this.now - report.at < HANDOFF_SILENCE_MS;
    if (joinable ? report.playback.playing && !playing : other.profile) return null;
    const position = playing ? positionAt(report, this.now) : report.playback.position;
    if (!joinable && !playing && position > 0 && position >= duration * WATCHED_PROGRESS_RATIO) return null;
    return { device, media, playing, position, duration, room, ...(roomName ? { roomName } : {}), ...other };
  }

  private other(profile: DeviceProfile): { profile?: DeviceProfile } {
    return profile.id === this.profile.id ? {} : { profile };
  }

  private sharesRoom({ profile, roomName }: HandoffOffer): boolean {
    if (!profile || !roomName) return false;
    return this.devices.some(({ id }) => {
      const signal = this.signals[id];
      return signal?.playback?.roomName === roomName && !this.other(signal.profile).profile;
    });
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
    return { state: 'online', playback: signal.playback, ...this.other(signal.profile) };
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
    const switched = this.switchProfile();
    if (!playback && !last && !switched) return;
    const changed = switched || this.hasChanged(now);
    if (!changed && (!playback?.playing || (last && now - last.at < HANDOFF_HEARTBEAT_MS))) return;
    this.announced = this.own;
    for (const { id } of this.devices) if (changed || this.signals[id] !== null) void this.announce(id);
  }

  private hasChanged(now: number): boolean {
    const playback = this.own?.playback;
    const last = this.announced;
    return !playback || !last || playback.playing !== last.playback.playing ||
      playback.roomName !== last.playback.roomName || playback.speed !== last.playback.speed ||
      playback.room !== last.playback.room || playback.media.magnet !== last.playback.media.magnet ||
      !isSameEpisode(playback.media, last.playback.media) ||
      Math.abs(playback.position - positionAt(last, now)) > JUMP_SECONDS;
  }

  private switchProfile(): boolean {
    const { announcedAs, profile } = this;
    this.announcedAs = profile;
    if (announcedAs.id === profile.id) return announcedAs.name !== profile.name;
    this.hidden.clear();
    this.endAsking();
    return true;
  }

  handleEvent(event: Record<string, unknown>): void {
    if (event.type === 'pause' && parseDeviceProfile(event.profile)?.id === this.profile.id) this.options.onPause();
    if (event.type === 'joinAsked') void this.answer(event.device, event.profile);
    if (event.type === 'joinAnswered') this.receiveAnswer(event.device, event.invite);
    if (event.type !== 'playing' || typeof event.device !== 'string') return;
    this.receive(event.device, event);
  }

  take(device?: string): HandoffOffer | null {
    this.tick();
    const offer = device ? this.offers.find(offer => offer.device.id === device) : this.offer;
    if (!offer || offer.profile) return null;
    const wasPlaying = this.reports[offer.device.id].playback.playing;
    this.dismiss(offer.device.id);
    if (wasPlaying) {
      this.options.call('device_pause', { device: offer.device.id, profile: this.profile }).catch(() => {
        if (offer.playing) this.options.onError(`${offer.device.name} could not be paused. Pause it there.`);
      });
    }
    return offer;
  }

  async askToJoin(device: LinkedDevice): Promise<void> {
    if (this.asking?.id === device.id && this.askedAs === this.profile.id) return;
    this.endAsking();
    this.asking = device;
    this.askedAs = this.profile.id;
    this.cancelAsking = this.setTimer(() => this.failJoin(device, 'unreachable'), JOIN_REQUEST_MS);
    try {
      await this.options.call('device_join', { device: device.id, profile: this.profile });
    } catch (reason) {
      const outdated = errorMessage(reason).includes('newer StreamsPlease version');
      if (this.asking === device) this.failJoin(device, outdated ? 'outdated' : 'unreachable');
    }
  }

  cancelJoin(): void {
    this.endAsking();
  }

  private async invitation(asker: DeviceProfile): Promise<string | null> {
    const guest = asker.id === this.profile.id ? null : asker.id;
    const invite = await this.options.call('room_pass', { guest }).catch(() => null);
    if (guest && invite) this.options.onInvite();
    return invite;
  }

  // Linking the device was the consent, so it gets an invitation without another question.
  private async answer(id: unknown, profile: unknown): Promise<void> {
    const device = this.devices.find((known) => known.id === id);
    const asker = parseDeviceProfile(profile);
    if (!device || !asker || this.closed) return;
    const room = this.options.room();
    const invite = room === null ? null : await this.invitation(asker);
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
    if (this.askedAs !== this.profile.id) return this.endAsking();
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

  private receive(device: string, report: Record<string, unknown>): void {
    if (this.closed || !this.devices.some(({ id }) => id === device)) return;
    this.tick();
    const playback = parseDevicePlayback(report.playback);
    const profile = parseDeviceProfile(report.profile);
    if (!profile || (!playback && report.playback !== null)) return;
    this.signals = { ...this.signals, [device]: { playback, profile, at: this.now } };
    this.show(device, playback, profile);
  }

  private show(device: string, playback: DevicePlayback | null, profile: DeviceProfile): void {
    this.options.onReport(device, playback);
    if (playback && this.stillHidden(device, playback)) return;
    this.hidden.delete(device);
    if (!playback) {
      this.forget(device);
      return;
    }
    this.reports = { ...this.reports, [device]: { playback, profile, at: this.now } };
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
      const reply = await this.options.call('device_playing', { device, playback, profile: this.profile });
      if (this.signals[device] === previous) this.receive(device, reply);
    } catch {
      if (this.signals[device] === previous) this.markUnreachable(device);
    }
  }
}
