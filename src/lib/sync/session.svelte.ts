import { createContext } from 'svelte';
import { SerialQueue } from '$lib/async/serial-queue';
import type { BackendCall } from '$lib/backend/commands';
import { errorMessage } from '$lib/errors';
import type { ProfileLink } from '$lib/types';
import type { SyncJournal } from '$lib/sync/journal';
import {
  captureProfile, materializeProfile, mergeProfiles, parseProfile, profileToken, serializeProfile,
  type ProfileData, type ProfileDocument
} from '$lib/sync/profile';

type Options = {
  call: BackendCall;
  journal: SyncJournal;
  snapshot: () => ProfileData;
  recover?: (previous: ProfileDocument) => void;
  apply: (data: ProfileData) => void;
};

export class ProfileSync {
  link = $state.raw<ProfileLink | null>(null);
  ready = $state(false);
  busy = $state(false);
  lastSync = $state(0);
  error = $state('');
  private readonly options: Options;
  private readonly writer = profileToken();
  private readonly queue = new SerialQueue();
  private base?: ProfileDocument;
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
        this.link = await this.options.call('profile_status');
        if (this.link) await this.exchange(this.link.id);
      } finally {
        this.ready = true;
      }
    });
  }

  connect(create: boolean): Promise<void> {
    return this.run(async () => {
      if (this.link || !this.ready) return;
      const local = this.options.snapshot();
      const initial = create ? captureProfile(undefined, local, profileToken(), this.writer, Date.now()) : undefined;
      const link = await this.options.call('profile_select', {
        initial: initial ? serializeProfile(initial) : null
      });
      if (!link || this.closed) return;
      this.link = link;
      this.base = initial ?? captureProfile(undefined, local, link.id, this.writer, 0);
      await this.exchange(link.id);
    });
  }

  disconnect(): Promise<void> {
    this.cancelTimer();
    return this.run(async () => {
      const id = this.link?.id;
      await this.options.call('profile_disconnect');
      this.link = null;
      this.base = undefined;
      this.saved = undefined;
      this.lastSync = 0;
      if (id) await this.options.journal.remove(id);
    });
  }

  changed(): void {
    if (!this.link || this.closed) return;
    this.cancelTimer();
    this.timer = setTimeout(() => { void this.sync(); }, 1200);
  }

  sync(): Promise<void> {
    this.cancelTimer();
    if (!this.link || this.closed || this.queued) return Promise.resolve();
    this.queued = true;
    return this.run(async () => {
      this.queued = false;
      if (this.link) await this.exchange(this.link.id);
    });
  }

  private async remember(document: ProfileDocument): Promise<void> {
    const serialized = serializeProfile(document);
    this.base = document;
    if (serialized === this.saved) return;
    await this.options.journal.save(document.id, serialized);
    this.saved = serialized;
  }

  private async exchange(id: string): Promise<void> {
    const { call, journal, snapshot, apply } = this.options;
    if (!this.base) {
      this.saved = await journal.read(id);
      if (this.closed) return;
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
      if (this.closed) return;
      await this.remember(captureProfile(this.base, snapshot(), id, this.writer, Date.now()));
      const { contents, revision } = await call('profile_read', { id });
      if (this.closed) return;
      const remote = parseProfile(contents, id);
      const current = snapshot();
      const local = captureProfile(this.base, current, id, this.writer, Date.now());
      const merged = mergeProfiles(local, remote);
      const next = serializeProfile(merged);
      const data = materializeProfile(merged, current.library);
      apply(data);
      await this.remember(merged);
      if (this.closed) return;
      if (next === serializeProfile(remote) ||
        await call('profile_write', { id, expected: revision, contents: next })) {
        this.lastSync = Date.now();
        return;
      }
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
