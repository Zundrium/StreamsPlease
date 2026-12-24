import { createContext } from 'svelte';
import { SerialQueue } from '$lib/async/serial-queue';
import type { BackendCall } from '$lib/backend/commands';
import { isRecord } from '$lib/catalog/guards';
import { errorMessage } from '$lib/errors';
import type { RoomChannel } from '$lib/room/protocol';
import type { DevicePairing, ProfileLink } from '$lib/types';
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
};

export class ProfileSync {
  link = $state.raw<ProfileLink | null>(null);
  ready = $state(false);
  busy = $state(false);
  lastSync = $state(0);
  error = $state('');
  unreadable = $state(false);
  pairing = $state.raw<DevicePairing | null>(null);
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
      this.endOffer();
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
    this.link = link;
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
    this.options.onDeviceEvent?.(event);
  }

  private linked(): Promise<void> {
    return this.run(async () => {
      this.endOffer();
      const link = await this.options.call('profile_status');
      if (link) await this.adopt(link, this.offered);
    });
  }

  private endOffer(): void {
    this.offering = false;
    this.pairing = null;
  }

  pair(): Promise<void> {
    this.offering = true;
    return this.run(async () => {
      if (!this.offering || !this.ready || (this.link && !this.link.devices)) return;
      await this.listen();
      this.offered = captureProfile(undefined, this.options.snapshot(), profileToken(), this.writer, Date.now());
      const pairing = await this.options.call('device_pair', { initial: serializeProfile(this.offered) });
      if (this.offering) this.pairing = pairing;
    });
  }

  stopPairing(): Promise<void> {
    if (!this.offering) return Promise.resolve();
    this.endOffer();
    return this.run(() => this.options.call('device_pair_stop'));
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

  private async joinDevice(code: string): Promise<void> {
    if (this.link || !this.ready) return;
    this.endOffer();
    this.options.snapshot();
    await this.listen();
    await this.adopt(await this.options.call('device_link', { code }));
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
    await this.exchange(link.id);
    if (!link.devices) {
      this.lastSync = Date.now();
      return;
    }
    await this.listen();
    for (const { id } of link.devices) {
      if (this.closed) return;
      const known = this.devices[id];
      if (known?.error && !retry) continue;
      let status: DeviceStatus;
      try {
        await this.exchange(link.id, id);
        this.lastSync = Date.now();
        status = { at: this.lastSync };
      } catch (reason) {
        status = { at: known?.at, error: errorMessage(reason) };
      }
      this.devices = { ...this.devices, [id]: status };
    }
    if (await this.exchange(link.id) && link.devices.length > 1) this.changed();
  }

  private async exchange(id: string, device: string | null = null): Promise<boolean> {
    const { call, journal, snapshot, apply } = this.options;
    if (!this.base) {
      this.saved = await journal.read(id);
      if (this.closed) return false;
      const current = snapshot();
      if (this.saved) {
        const previous = parseProfile(this.saved, id);
        this.options.recover?.(previous);
        this.base = previous;
      } else {
        this.base = captureProfile(undefined, current, id, this.writer, 0);
      }
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      if (this.closed) return false;
      await this.remember(captureProfile(this.base, snapshot(), id, this.writer, Date.now()));
      const { contents, revision } = await call('profile_read', { id, device });
      if (this.closed) return false;
      const remote = parseProfile(contents, id);
      const current = snapshot();
      const local = captureProfile(this.base, current, id, this.writer, Date.now());
      const merged = mergeProfiles(local, remote);
      const next = serializeProfile(merged);
      const data = materializeProfile(merged, current.library);
      apply(data);
      await this.remember(merged);
      if (this.closed) return false;
      if (next === serializeProfile(remote)) return false;
      if (await call('profile_write', { id, device, expected: revision, contents: next })) return true;
    }
    throw new Error('The profile is changing on another device. Sync will retry automatically.');
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  dispose(): void {
    this.closed = true;
    this.cancelTimer();
  }
}

export const [getProfileSync, setProfileSync] = createContext<ProfileSync>();
