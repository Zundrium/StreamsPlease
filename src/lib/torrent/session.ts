import { Generation } from '$lib/async/generation';
import { SerialQueue } from '$lib/async/serial-queue';
import { chooseVideoFile } from '$lib/torrent/media';
import type { AddTorrentResponse, CurrentTorrent, TorrentDetails } from '$lib/torrent/types';

export type TorrentBackend = {
  addMagnet: (magnet: string, episode?: string, requestId?: number) => Promise<AddTorrentResponse | null>;
  cancelMagnet?: (requestId: number) => Promise<void>;
  release: (id: number) => Promise<void>;
};

export type TorrentSessionHooks = {
  stopPlayback: (previous: CurrentTorrent) => Promise<void>;
  onCleared: () => void;
  onStarted: (torrent: CurrentTorrent, isCurrent: () => boolean) => Promise<void> | void;
};

export type TorrentStartResult =
  | { status: 'started'; torrent: CurrentTorrent }
  | { status: 'superseded' };

const SUPERSEDED: TorrentStartResult = { status: 'superseded' };

export class TorrentSession {
  private readonly backend: TorrentBackend;
  private readonly hooks: TorrentSessionHooks;
  private currentValue: CurrentTorrent | null = null;
  private lookupId?: number;
  private readonly starts = new Generation();
  private readonly queue = new SerialQueue();

  constructor(backend: TorrentBackend, hooks: TorrentSessionHooks) {
    this.backend = backend;
    this.hooks = hooks;
  }

  get current(): CurrentTorrent | null {
    return this.currentValue;
  }

  start(magnet: string, episode?: string, solo = false): Promise<TorrentStartResult> {
    const generation = this.supersede();
    return this.queue.run(async () => {
      if (!this.starts.isCurrent(generation)) return SUPERSEDED;
      try {
        return await this.replace(magnet, generation, solo, episode);
      } catch (reason) {
        if (!this.starts.isCurrent(generation)) return SUPERSEDED;
        throw reason;
      }
    });
  }

  stop(): Promise<void> {
    this.supersede();
    return this.queue.run(() => this.clear());
  }

  private supersede() {
    const id = this.lookupId;
    this.lookupId = undefined;
    if (id !== undefined) void this.backend.cancelMagnet?.(id).catch(() => undefined);
    return this.starts.next();
  }

  private async lookup(magnet: string, generation: number, solo: boolean, episode?: string) {
    this.lookupId = solo ? crypto.getRandomValues(new Uint32Array(1))[0] : undefined;
    try {
      while (this.starts.isCurrent(generation)) {
        const response = await this.backend.addMagnet(magnet, episode, this.lookupId);
        if (response) return response;
        if (!solo) throw new Error('No peers provided the file list in time.');
      }
    } finally {
      this.lookupId = undefined;
    }
  }

  private async replace(magnet: string, generation: number, solo: boolean, episode?: string): Promise<TorrentStartResult> {
    await this.clear();
    if (!this.starts.isCurrent(generation)) return SUPERSEDED;

    const response = await this.lookup(magnet, generation, solo, episode);
    if (!response) return SUPERSEDED;
    if (response.id === undefined) throw new Error('The torrent engine did not return a session ID.');
    if (!this.starts.isCurrent(generation)) {
      await this.release(response.id);
      return SUPERSEDED;
    }

    return this.activate(response.id, response.details, generation);
  }

  private async activate(id: number, details: TorrentDetails, generation: number): Promise<TorrentStartResult> {
    const chosen = chooseVideoFile(details.files);
    if (!chosen) {
      await this.release(id);
      throw new Error('This torrent does not contain a supported video file.');
    }

    const torrent: CurrentTorrent = { id, details, video: chosen.file, fileId: chosen.fileId };
    this.currentValue = torrent;
    const isCurrent = () => this.starts.isCurrent(generation);
    await this.hooks.onStarted(torrent, isCurrent);
    return isCurrent() ? { status: 'started', torrent } : SUPERSEDED;
  }

  private async clear(): Promise<void> {
    const previous = this.currentValue;
    if (!previous) return;
    await this.hooks
      .stopPlayback(previous)
      .catch((reason) => console.warn('The previous episode could not be stopped.', reason));
    await this.release(previous.id);
    this.currentValue = null;
    this.hooks.onCleared();
  }

  private async release(id: number): Promise<void> {
    await this.backend
      .release(id)
      .catch((reason) => console.warn(`Torrent ${id} could not be released from the session.`, reason));
  }
}
