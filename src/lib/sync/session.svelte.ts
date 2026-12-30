import { createContext } from 'svelte';
import { SerialQueue } from '$lib/async/serial-queue';
import type { BackendCall } from '$lib/backend/command-contract';
import { isRecord } from '$lib/shared/guards';
import { errorMessage } from '$lib/shared/errors';
import type { RoomChannel } from '$lib/room/protocol';
import { NearbySession } from '$lib/nearby/session.svelte';
import type { NearbyTarget } from '$lib/nearby/types';
import type { DevicePairing, LinkedDevice, ProfileLink } from '$lib/sync/types';
import type { SyncJournal } from '$lib/sync/journal';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profileToken, serializeProfile,
  type ProfileData, type ProfileDocument
} from '$lib/sync/profile';

const CHANGE_DELAY = 1_200;
const DEVICE_INTERVAL = 15_000;

type DeviceStatus = { at?: number; error?: string };
type Options = {
  call: BackendCall;
  channel: () => RoomChannel;
  journal: SyncJournal;
  snapshot: () => ProfileData;
  recover?: (previous: ProfileDocument) => void;
  apply: (data: ProfileData) => void;
  onDeviceEvent?: (event: Record<string, unknown>) => void;
  onLinked?: (device: LinkedDevice) => void;
};

export class ProfileSync {
  link = $state.raw<ProfileLink | null>(null);
  ready = $state(false);
  busy = $state(false);
  lastSync = $state(0);
  error = $state('');
  unreadable = $state(false);
  pairing = $state.raw<DevicePairing | null>(null);
  finding = $state(false);
  readonly pairingOpen = $derived(this.finding || Boolean(this.pairing));
  readonly nearby: NearbySession;
  devices = $state.raw<Record<string, DeviceStatus>>({});
  private readonly options: Options;
  private readonly writer = profileToken();
  private readonly queue = new SerialQueue();
  private base?: ProfileDocument;
  private offered?: ProfileDocument;
  private offering = false;
  listening = $state(false);
  private saved?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private queued = false;

  constructor(options: Options) {
    this.options = options;
    this.nearby = new NearbySession(options.call, options.channel);
  }

  private run(task: () => Promise<void>): Promise<void> {
    return this.queue.run(async () => {
      if (this.closed) return;
      this.busy = true;
      try {
        await task();
        this.error = '';
      } catch (reason) {
        this.error = errorMessage(reason);
      } finally {
        this.busy = false;
      }
    });
  }

  start(): Promise<void> {
    return this.run(async () => {
      try {
        this.unreadable = true;
        this.link = await this.options.call('profile_status');
        this.unreadable = false;
        if (this.link) await this.exchangeAll(this.link);
      } finally {
        this.ready = true;
      }
    });
  }

  connect(create: boolean): Promise<void> {
    return this.run(async () => {
      if (this.link || !this.ready) return;
      await this.withdrawOffer();
      const local = this.options.snapshot();
      const initial = create ? captureProfile(undefined, local, profileToken(), this.writer, Date.now()) : undefined;
      const link = await this.options.call('profile_select', {
        initial: initial ? serializeProfile(initial) : null
      });
      if (link) await this.adopt(link, initial);
    });
  }

  private async adopt(link: ProfileLink, initial?: ProfileDocument): Promise<void> {
    if (this.closed) return;
    this.finding = false;
    const known = new Set(this.link?.devices?.map(({ id }) => id));
    this.link = link;
    const added = link.devices?.findLast(({ id }) => !known.has(id));
    if (added) this.options.onLinked?.(added);
    this.base ??= initial?.id === link.id
      ? initial : captureProfile(undefined, this.options.snapshot(), link.id, this.writer, 0);
    await this.exchangeAll(link);
  }

  private async listen(): Promise<void> {
    if (this.listening) return;
    const onEvent = this.options.channel();
    onEvent.onmessage = (event) => this.receive(event);
    await this.options.call('device_listen', { onEvent });
    this.listening = true;
  }

  private receive(event: unknown): void {
    if (!isRecord(event) || this.closed) return;
    if (event.type === 'changed') void this.sync(false);
    if (event.type === 'linked') void this.linked();
    if (event.type === 'pairingFailed' && this.offering) this.offerFailed(event.error);
    this.options.onDeviceEvent?.(event);
  }

  private linked(): Promise<void> {
    return this.run(async () => {
      this.endOffer();
      const link = await this.options.call('profile_status');
      if (link) await this.adopt(link, this.offered);
    });
  }

  private offerFailed(error: unknown): void {
    this.endOffer();
    this.error = errorMessage(error);
  }

  private endOffer(): void {
    this.nearby.stop();
    this.offering = false;
    this.pairing = null;
  }

  pair(): Promise<void> {
    if (this.closed || this.offering || !this.ready || (this.link && !this.link.devices)) return Promise.resolve();
    this.offering = true;
    return this.run(async () => {
      if (!this.offering || (this.link && !this.link.devices)) return;
      await this.showOffer().catch(reason => {
        this.endOffer();
        throw reason;
      });
    });
  }

  private async showOffer(): Promise<void> {
    await this.listen();
    if (this.closed || !this.offering) return;
    this.offered = captureProfile(undefined, this.options.snapshot(), profileToken(), this.writer, Date.now());
    const initial = serializeProfile(this.offered);
    const pairing = await this.options.call('device_pair', { initial, onNearby: this.nearby.listen() });
    if (this.offering) this.pairing = pairing;
  }

  private async withdrawOffer(): Promise<void> {
    if (!this.offering) return;
    this.endOffer();
    await this.options.call('device_pair_stop');
  }

  stopPairing(): Promise<void> {
    if (!this.offering) return Promise.resolve();
    const issued = Boolean(this.pairing);
    this.endOffer();
    const stop = () => this.options.call('device_pair_stop').catch(reason => {
      if (!this.closed) this.error = errorMessage(reason);
    });
    return issued ? stop() : this.queue.run(stop);
  }

  join(code: string): Promise<void> {
    return this.run(() => this.joinDevice(code));
  }

  scan(): Promise<void> {
    return this.run(async () => {
      const code = await this.options.call('device_scan');
      if (code) await this.joinDevice(code);
    });
  }

  joinNearby(target: NearbyTarget): Promise<void> {
    return this.run(() => this.joinDevice(target));
  }

  private async joinDevice(code: string | NearbyTarget): Promise<void> {
    if ((this.link && !this.link.devices) || !this.ready) return;
    await this.withdrawOffer();
    this.options.snapshot();
    await this.listen();
    const link = typeof code === 'string'
      ? await this.options.call('device_link', { code }) : await this.options.call('device_nearby', code);
    await this.adopt(link);
  }

  removeDevice(device: string): Promise<void> {
    return this.run(async () => {
      if (!this.link?.devices?.some((known) => known.id === device)) return;
      const { id } = this.link;
      const link = await this.options.call('device_remove', { device });
      if (link) this.link = link;
      else await this.forget(id);
    });
  }

  disconnect(): Promise<void> {
    this.cancelTimer();
    return this.run(async () => {
      const id = this.link?.id;
      await this.options.call('profile_disconnect');
      await this.forget(id);
    });
  }

  private async forget(id: string | undefined): Promise<void> {
    this.cancelTimer();
    this.link = null;
    this.unreadable = false;
    this.endOffer();
    this.devices = {};
    this.base = undefined;
    this.offered = undefined;
    this.saved = undefined;
    this.lastSync = 0;
    if (id) await this.options.journal.remove(id);
  }

  changed(): void {
    if (!this.link || this.closed) return;
    this.cancelTimer();
    const next = this.link.devices ? this.lastSync + DEVICE_INTERVAL - Date.now() : 0;
    this.timer = setTimeout(() => { void this.sync(false); }, Math.max(CHANGE_DELAY, next));
  }

  sync(retry = true): Promise<void> {
    this.cancelTimer();
    if (!this.link || this.closed || this.queued) return Promise.resolve();
    this.queued = true;
    return this.run(async () => {
      this.queued = false;
      if (this.link) await this.exchangeAll(this.link, retry);
    });
  }

  private async remember(document: ProfileDocument): Promise<void> {
    const serialized = serializeProfile(document);
    this.base = document;
    if (serialized === this.saved) return;
    await this.options.journal.save(document.id, serialized);
    this.saved = serialized;
  }

  private async exchangeAll(link: ProfileLink, retry = true): Promise<void> {
    const failed = link.devices && await this.listen().then(() => null, (reason: unknown) => ({ reason }));
    await this.exchange(link.id);
    if (failed) throw failed.reason;
    if (!link.devices) {
      this.lastSync = Date.now();
      return;
    }
    for (const { id } of link.devices) {
      if (this.closed) return;
      if (this.devices[id]?.error && !retry) continue;
      await this.exchangeDevice(link.id, id);
    }
    if (await this.exchange(link.id) && link.devices.length > 1) this.changed();
  }

  private async exchangeDevice(profile: string, id: string): Promise<void> {
    const known = this.devices[id];
    let status: DeviceStatus;
    try {
      await this.exchange(profile, id);
      this.lastSync = Date.now();
      status = { at: this.lastSync };
    } catch (reason) {
      status = { at: known?.at, error: errorMessage(reason) };
    }
    this.devices = { ...this.devices, [id]: status };
  }

  private async restore(id: string): Promise<void> {
    this.saved = await this.options.journal.read(id);
    if (this.closed) return;
    const current = this.options.snapshot();
    if (this.saved) {
      const previous = parseProfile(this.saved, id);
      this.options.recover?.(previous);
      this.base = previous;
    } else {
      this.base = captureProfile(undefined, current, id, this.writer, 0);
    }
  }

  private merge(remote: ProfileDocument): { merged: ProfileDocument; next: string } {
    const current = this.options.snapshot();
    const local = captureProfile(this.base, current, remote.id, this.writer, Date.now());
    const merged = mergeProfiles(local, remote);
    const next = serializeProfile(merged);
    this.options.apply(materializeProfile(merged, current.library));
    return { merged, next };
  }

  private async exchange(id: string, device: string | null = null): Promise<boolean> {
    if (!this.base) await this.restore(id);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (this.closed) return false;
      await this.remember(captureProfile(this.base, this.options.snapshot(), id, this.writer, Date.now()));
      const { contents, revision } = await this.options.call('profile_read', { id, device });
      if (this.closed) return false;
      const remote = parseProfile(contents, id);
      const { merged, next } = this.merge(remote);
      await this.remember(merged);
      if (this.closed || next === serializeProfile(remote)) return false;
      if (await this.options.call('profile_write', { id, device, expected: revision, contents: next })) return true;
    }
    throw new Error('The profile is changing on another device. Sync will retry automatically.');
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  dispose(): void {
    this.closed = true;
    void this.stopPairing();
    this.cancelTimer();
  }
}

export const [getProfileSync, setProfileSync] = createContext<ProfileSync>();
