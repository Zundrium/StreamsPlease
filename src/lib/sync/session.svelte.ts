import { createContext } from 'svelte';
import { SerialQueue } from '$lib/async/serial-queue';
import type { BackendCall } from '$lib/backend/command-contract';
import { isRecord } from '$lib/shared/guards';
import { errorMessage } from '$lib/shared/errors';
import type { RoomChannel } from '$lib/room/protocol';
import { NearbySession } from '$lib/nearby/session.svelte';
import type { NearbyTarget } from '$lib/nearby/types';
import { DeviceStatus, profileCopy, type ProfileCopy } from '$lib/sync/device-status.svelte';
import type { DevicePairing, LinkedDevice, ProfileLink } from '$lib/sync/types';
import type { SyncJournal } from '$lib/sync/journal';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profileToken, serializeProfile,
  type ProfileData, type ProfileDocument
} from '$lib/sync/profile';

const CHANGE_DELAY = 1_200;
const REVIEW_DELAY = 500;
const DEVICE_INTERVAL = 15_000;
const RENEW_AFTER = 0.8;
const RENEW_RETRY = 10_000;
const REMOVED = 'This device was removed from your linked devices. Link it again to sync.';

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
  joining = $state(false);
  readonly nearby: NearbySession;
  devices = $state.raw<Record<string, DeviceStatus>>({});
  private readonly options: Options;
  private readonly writer = profileToken();
  private readonly queue = new SerialQueue();
  private base?: ProfileDocument;
  private offered?: ProfileDocument;
  private readonly offers = new SerialQueue();
  offering = $state(false);
  private discovering = false;
  private turn = 0;
  private renewal?: ReturnType<typeof setTimeout>;
  listening = $state(false);
  private saved?: string;
  private copied?: ProfileCopy;
  private timer?: ReturnType<typeof setTimeout>;
  private reviewing?: ReturnType<typeof setTimeout>;
  private closed = false;
  private queued = false;

  constructor(options: Options) {
    this.options = options;
    this.nearby = new NearbySession(options.call, options.channel);
  }

  get pairingOpen(): boolean {
    return this.joining || Boolean(this.nearby.prompt);
  }

  get linkable(): boolean {
    return this.ready && !this.unreadable && (!this.link || Boolean(this.link.devices));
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
        this.review();
      }
    });
  }

  start(): Promise<void> {
    return this.run(async () => {
      try {
        this.unreadable = true;
        this.setLink(await this.options.call('profile_status'));
        this.unreadable = false;
        if (this.link) await this.exchangeAll(this.link);
      } finally {
        this.ready = true;
        void this.restart();
      }
    });
  }

  connect(create: boolean): Promise<void> {
    return this.run(async () => {
      if (this.link || !this.ready || this.joining) return;
      await this.withdraw();
      const local = this.options.snapshot();
      const initial = create ? captureProfile(undefined, local, profileToken(), this.writer, Date.now()) : undefined;
      const link = await this.options.call('profile_select', {
        initial: initial ? serializeProfile(initial) : null
      });
      if (link) await this.adopt(link, initial);
    }).then(() => this.pairAgain());
  }

  private async adopt(link: ProfileLink, initial?: ProfileDocument): Promise<void> {
    if (this.closed) return;
    this.setLink(link);
    void this.restart();
    this.base ??= initial?.id === link.id
      ? initial : captureProfile(undefined, this.options.snapshot(), link.id, this.writer, 0);
    await this.exchangeAll(link);
  }

  private setLink(link: ProfileLink | null): void {
    this.link = link;
    const previous = this.devices;
    const linked = link?.devices ?? [];
    this.devices = Object.fromEntries(linked.map(({ id }) => [id, previous[id] ?? new DeviceStatus()]));
    for (const [id, status] of Object.entries(previous)) if (!this.isLinked(id)) status.dispose();
  }

  private added(link: ProfileLink | null): LinkedDevice | undefined {
    return link?.devices?.find(({ id }) => !this.isLinked(id));
  }

  // The list can change while this waits for its turn, so it is read again.
  private adoptDevice(added?: LinkedDevice, initial?: ProfileDocument): Promise<void> {
    return this.run(async () => {
      const link = await this.options.call('profile_status');
      if (!link || this.closed) return;
      if (added) this.options.onLinked?.(added);
      await this.adopt(link, initial);
    });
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
    if (event.type === 'grouped') void this.grouped();
    if (event.type === 'removed') void this.removed();
    if (event.type === 'linked') void this.linked();
    if (event.type === 'pairingFailed' && this.offering) this.offerFailed(event.error);
    this.options.onDeviceEvent?.(event);
  }

  private async linked(): Promise<void> {
    this.endOffer();
    const link = await this.options.call('profile_status').catch(() => null);
    await this.adoptDevice(this.added(link), this.offered);
    await this.pairAgain();
  }

  private removed(): Promise<void> {
    return this.run(async () => {
      const { link } = this;
      if (!link || await this.options.call('profile_status')) return;
      await this.forget(link.id);
      this.nearby.message = REMOVED;
    });
  }

  private grouped(): Promise<void> {
    return this.run(async () => {
      const link = await this.options.call('profile_status');
      if (link?.devices) this.regroup(link);
    });
  }

  private regroup(link: ProfileLink): void {
    if (this.closed) return;
    this.setLink(link);
    if (!this.pairingOpen) void this.restart();
    this.changed();
  }

  private offerFailed(error: unknown): void {
    this.endOffer();
    this.nearby.message = errorMessage(error);
    void this.pairAgain();
  }

  private endOffer(searching = false): void {
    this.turn++;
    clearTimeout(this.renewal);
    this.offering = false;
    this.pairing = null;
    if (searching) this.nearby.hide();
    else this.nearby.stop();
  }

  discover(): Promise<void> {
    this.discovering = true;
    return this.pair();
  }

  private pairAgain(): Promise<void> {
    return this.discovering ? this.pair() : Promise.resolve();
  }

  private async restart(): Promise<void> {
    if (this.joining) return;
    await this.withdraw();
    await this.pairAgain();
  }

  pair(): Promise<void> {
    if (this.closed || this.offering || this.joining || !this.linkable) return Promise.resolve();
    this.offering = true;
    const turn = ++this.turn;
    return this.offers.run(() => this.showOffer(turn).catch(reason => {
      if (turn !== this.turn) return;
      this.endOffer();
      this.nearby.message = errorMessage(reason);
    }));
  }

  private prepareOffer(): string {
    this.offered = captureProfile(undefined, this.options.snapshot(), profileToken(), this.writer, Date.now());
    return serializeProfile(this.offered);
  }

  private async showOffer(turn: number): Promise<void> {
    if (turn !== this.turn) return;
    await this.listen();
    if (turn !== this.turn) return;
    const initial = this.prepareOffer();
    const pairing = await this.options.call('device_pair', { initial, onNearby: this.nearby.listen() });
    if (turn !== this.turn) return;
    this.keepOffer(pairing);
    if (this.discovering) void this.nearby.browse();
  }

  private keepOffer(pairing: DevicePairing): void {
    this.pairing = pairing;
    if (this.discovering) this.renewLater(pairing.expiresIn * 1_000 * RENEW_AFTER);
  }

  private renewLater(delay: number): void {
    clearTimeout(this.renewal);
    this.renewal = setTimeout(() => void this.renew(), delay);
  }

  private async renew(): Promise<void> {
    if (this.nearby.matched) return this.renewLater(RENEW_RETRY);
    if (this.nearby.unavailable) return this.restart();
    const { turn } = this;
    await this.offers.run(async () => {
      if (turn !== this.turn) return;
      const pairing = await this.options.call('device_pair_renew', { initial: this.prepareOffer() });
      if (turn === this.turn) this.keepOffer(pairing);
    }).catch(() => turn === this.turn ? this.restart() : undefined);
  }

  private withdraw(searching = false): Promise<void> {
    const issued = this.offering;
    this.endOffer(searching);
    if (!issued) return Promise.resolve();
    return this.offers.run(() => this.options.call('device_pair_stop')).catch(reason => {
      if (!this.closed) this.error = errorMessage(reason);
    });
  }

  stopPairing(): Promise<void> {
    this.discovering = false;
    return this.withdraw();
  }

  retryPairing(): Promise<void> {
    this.nearby.message = '';
    return this.restart();
  }

  cancelPairing(): Promise<void> {
    this.nearby.cancel();
    return this.joining ? Promise.resolve() : this.restart();
  }

  join(code: string): Promise<void> {
    return this.redeem(() => this.joinDevice(code));
  }

  scan(): Promise<void> {
    return this.redeem(async () => {
      const code = await this.options.call('device_scan');
      return code ? this.joinDevice(code) : null;
    });
  }

  joinNearby(target: NearbyTarget): Promise<void> {
    return this.redeem(() => this.joinDevice(target));
  }

  private async redeem(task: () => Promise<ProfileLink | null>): Promise<void> {
    if (this.joining || !this.linkable) return;
    this.joining = true;
    this.nearby.message = '';
    const link = await task().catch(reason => {
      this.nearby.message ||= errorMessage(reason);
      return null;
    });
    this.joining = false;
    return link ? this.adoptDevice(this.added(link)) : this.restart();
  }

  private async joinDevice(code: string | NearbyTarget): Promise<ProfileLink> {
    const scanned = typeof code === 'string';
    await this.withdraw(!scanned);
    this.options.snapshot();
    await this.listen();
    return scanned ? this.options.call('device_link', { code }) : this.options.call('device_nearby', code);
  }

  removeDevice(device: string): Promise<void> {
    return this.run(async () => {
      if (!this.link?.devices?.some((known) => known.id === device)) return;
      const { id } = this.link;
      const link = await this.options.call('device_remove', { device });
      if (!link) return this.forget(id);
      this.setLink(link);
      void this.restart();
      await this.exchangeAll(link, false);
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
    this.setLink(null);
    this.unreadable = false;
    this.endOffer();
    this.base = undefined;
    this.offered = undefined;
    this.saved = undefined;
    this.copied = undefined;
    this.lastSync = 0;
    void this.pairAgain();
    if (id) await this.options.journal.remove(id);
  }

  changed(): void {
    if (!this.link || this.closed) return;
    this.cancelTimer();
    this.reviewing ??= setTimeout(() => this.reviewChange(), REVIEW_DELAY);
    const next = this.link.devices ? this.lastSync + DEVICE_INTERVAL - Date.now() : 0;
    this.timer = setTimeout(() => { void this.sync(false); }, Math.max(CHANGE_DELAY, next));
  }

  private copy(document: ProfileDocument): ProfileCopy {
    return (this.copied = profileCopy(document, this.copied));
  }

  private localCopy(): ProfileCopy | undefined {
    if (!this.link?.devices || !this.base || this.closed) return;
    try {
      return this.copy(captureProfile(this.base, this.options.snapshot(), this.link.id, this.writer, Date.now()));
    } catch {
      return undefined; // The sync itself reports why the profile cannot be read.
    }
  }

  private review(): void {
    const local = this.localCopy();
    if (local) for (const status of Object.values(this.devices)) status.compare(local);
  }

  // During a sync the other device may have sent the change, so only an edit made here counts.
  private reviewChange(): void {
    this.reviewing = undefined;
    const known = this.busy && this.base && this.copy(this.base);
    if (!known || this.localCopy() !== known) this.review();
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
    const unreachable = link.devices.filter(({ id }) => this.devices[id]?.error);
    await this.exchangeDevices(link.id, link.devices.filter((device) => !unreachable.includes(device)));
    if (retry) await this.exchangeDevices(link.id, unreachable);
    if (await this.exchange(link.id) && link.devices.length > 1) this.changed();
  }

  private async exchangeDevices(profile: string, devices: LinkedDevice[]): Promise<void> {
    for (const id of await this.shareGroup(devices)) {
      if (this.closed) return;
      if (this.isLinked(id)) await this.exchangeDevice(profile, id);
    }
  }

  private isLinked(id: string): boolean {
    return Boolean(this.link?.devices?.some((device) => device.id === id));
  }

  // The newest device goes first, so it knows the others before they contact it.
  private async shareGroup(devices: LinkedDevice[]): Promise<string[]> {
    const reached: string[] = [];
    for (const { id } of devices.toReversed()) {
      if (this.closed) break;
      if (this.isLinked(id) && await this.shareDevices(id)) reached.unshift(id);
    }
    return reached;
  }

  private async shareDevices(device: string): Promise<boolean> {
    try {
      const link = await this.options.call('device_group', { device });
      if (link) this.regroup(link);
      return true;
    } catch (reason) {
      this.devices[device]?.fail(reason, false);
      return false;
    }
  }

  private async exchangeDevice(profile: string, id: string): Promise<void> {
    const status = this.devices[id];
    status.begin();
    try {
      await this.exchange(profile, id);
      if (this.closed || !this.base) return;
      this.lastSync = Date.now();
      status.finish(this.copy(this.base));
    } catch (reason) {
      status.fail(reason, true);
    }
    const local = this.localCopy();
    if (local) this.devices[id]?.compare(local);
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
    this.options.apply(materializeProfile(merged, current.library, current.profiles?.list));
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
    clearTimeout(this.reviewing);
    for (const status of Object.values(this.devices)) status.dispose();
  }
}

export const [getProfileSync, setProfileSync] = createContext<ProfileSync>();
