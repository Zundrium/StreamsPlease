import type { BackendCall } from '$lib/backend/commands';
import { isRecord } from '$lib/catalog/guards';
import { WATCHED_PROGRESS_RATIO } from '$lib/library';
import { isPlaybackSpeed, MAX_POSITION_SECONDS, parseRoomMedia, type RoomMedia } from '$lib/room/protocol';
import { isSameEpisode } from '$lib/room/queue';
import type { DevicePlayback, LinkedDevice } from '$lib/types';

export const HANDOFF_HEARTBEAT_MS = 15_000;
export const HANDOFF_SILENCE_MS = 45_000;
const JUMP_SECONDS = 3;

type Report = { playback: DevicePlayback; at: number };
type Options = {
  call: BackendCall;
  onPause: () => void;
  onError: (message: string) => void;
  now?: () => number;
};

export type HandoffOffer = {
  device: LinkedDevice;
  media: RoomMedia;
  playing: boolean;
  position: number;
  duration: number;
};

function isSeconds(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= MAX_POSITION_SECONDS;
}

export function parseDevicePlayback(value: unknown): DevicePlayback | null {
  if (!isRecord(value)) return null;
  const media = parseRoomMedia(value.media);
  const { playing, position, duration, speed } = value;
  if (!media || typeof playing !== 'boolean' || !isSeconds(position) || !isSeconds(duration) || !isPlaybackSpeed(speed)) return null;
  return { media, playing, position, duration, speed };
}

function positionAt({ playback, at }: Report, now: number): number {
  if (!playback.playing) return playback.position;
  const position = playback.position + (Math.max(0, now - at) / 1_000) * playback.speed;
  return Math.min(position, Math.max(playback.duration, playback.position));
}

export class DeviceHandoff {
  private devices = $state.raw<LinkedDevice[]>([]);
  private reports = $state.raw<Record<string, Report>>({});
  private now = $state(0);
  private readonly options: Options;
  private readonly clock: () => number;
  private readonly sending = new Set<string>();
  private readonly outdated = new Set<string>();
  private readonly unreachable = new Set<string>();
  private own: Report | null = null;
  private announced: Report | null = null;
  private readonly hidden = new Map<string, { media: RoomMedia; paused: boolean; position: number }>();
  private closed = false;

  constructor(options: Options) {
    this.options = options;
    this.clock = options.now ?? Date.now;
    this.now = this.clock();
  }

  get offer(): HandoffOffer | null {
    const offers = this.devices.flatMap((device) => {
      const report = this.reports[device.id];
      if (!report) return [];
      const playing = report.playback.playing && this.now - report.at < HANDOFF_SILENCE_MS;
      const position = playing ? positionAt(report, this.now) : report.playback.position;
      if (!playing && position > 0 && position >= report.playback.duration * WATCHED_PROGRESS_RATIO) return [];
      return [{ device, media: report.playback.media, playing, position, duration: report.playback.duration, at: report.at }];
    });
    offers.sort((left, right) => Number(right.playing) - Number(left.playing) || right.at - left.at);
    if (!offers[0]) return null;
    const { at: _at, ...offer } = offers[0];
    return offer;
  }

  tick = (): void => {
    this.now = this.clock();
  };

  connect(devices: LinkedDevice[]): void {
    const known = new Set(this.devices.map(({ id }) => id));
    this.devices = devices;
    this.reports = Object.fromEntries(devices.flatMap(({ id }) => this.reports[id] ? [[id, this.reports[id]]] : []));
    for (const { id } of devices) if (!known.has(id)) void this.announce(id);
  }

  refresh = (): void => {
    for (const { id } of this.devices) void this.announce(id);
  };

  update(playback: DevicePlayback | null): void {
    const now = this.clock();
    this.own = playback && { playback, at: now };
    if (playback?.playing) this.hidePaused(playback.media);
    const last = this.announced;
    if (!playback && !last) return;
    const changed = !playback || !last || playback.playing !== last.playback.playing ||
      playback.speed !== last.playback.speed || playback.media.magnet !== last.playback.media.magnet ||
      !isSameEpisode(playback.media, last.playback.media) ||
      Math.abs(playback.position - positionAt(last, now)) > JUMP_SECONDS;
    if (!changed && (!playback.playing || now - last.at < HANDOFF_HEARTBEAT_MS)) return;
    this.announced = this.own;
    for (const { id } of this.devices) if (changed || !this.unreachable.has(id)) void this.announce(id);
  }

  handleEvent(event: Record<string, unknown>): void {
    if (event.type === 'pause') this.options.onPause();
    if (event.type !== 'playing' || typeof event.device !== 'string') return;
    this.unreachable.delete(event.device);
    this.receive(event.device, event.playback);
  }

  take(): HandoffOffer | null {
    this.tick();
    const offer = this.offer;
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

  // Stays hidden until that device plays something else or starts this episode again.
  dismiss(device: string): void {
    const report = this.reports[device];
    if (report) {
      const { media, playing, position } = report.playback;
      this.hidden.set(device, { media, paused: !playing, position });
    }
    this.forget(device);
  }

  private forget(device: string): void {
    const { [device]: _dismissed, ...reports } = this.reports;
    this.reports = reports;
  }

  dispose(): void {
    this.closed = true;
  }

  private hidePaused(media: RoomMedia): void {
    for (const [device, { playback }] of Object.entries(this.reports)) {
      if (!playback.playing && isSameEpisode(playback.media, media)) this.dismiss(device);
    }
  }

  private receive(device: string, value: unknown): void {
    if (this.closed || !this.devices.some(({ id }) => id === device)) return;
    this.tick();
    const playback = parseDevicePlayback(value);
    const hidden = this.hidden.get(device);
    if (hidden && playback && isSameEpisode(hidden.media, playback.media)) {
      const resumed = hidden.paused && (playback.playing || playback.position > hidden.position + JUMP_SECONDS);
      if (!resumed) {
        hidden.paused = !playback.playing;
        hidden.position = playback.position;
        return;
      }
    }
    this.hidden.delete(device);
    if (!playback) {
      this.forget(device);
      return;
    }
    this.reports = { ...this.reports, [device]: { playback, at: this.now } };
  }

  // One message per device at a time, so an older position never arrives after a newer one.
  private async announce(device: string): Promise<void> {
    this.outdated.add(device);
    if (this.sending.has(device)) return;
    this.sending.add(device);
    while (!this.closed && this.outdated.delete(device)) {
      try {
        const playback = this.own && { ...this.own.playback, position: positionAt(this.own, this.clock()) };
        this.receive(device, await this.options.call('device_playing', { device, playback }));
        this.unreachable.delete(device);
      } catch {
        this.unreachable.add(device);
      }
    }
    this.sending.delete(device);
  }
}
