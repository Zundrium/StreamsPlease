import { errorMessage } from '$lib/shared/errors';
import type { ProfileDocument } from '$lib/sync/profile';

export const POSITION_GRACE = 30_000;
const SHOW_AFTER = 1_000;
const SHOW_ROUTINE_AFTER = 5_000;

export type SyncState = 'first' | 'syncing' | 'failed' | 'waiting' | 'current';
export type ProfileCopy = { contents: string; edits: string };
type Timer = ReturnType<typeof setTimeout>;
type Summarized = { name: string; status: DeviceStatus; offline: boolean };

function libraryEdits(rows: ProfileDocument['library']) {
  return rows.map(({ key, value }) => [
    key, value && [value.following, value.discoveryVerdict, value.libraryDismissed, value.episodes]
  ]);
}

export function profileCopy({ library, friends, profiles, ...rest }: ProfileDocument, known?: ProfileCopy): ProfileCopy {
  const contents = JSON.stringify([rest, library, friends, profiles]);
  if (known?.contents === contents) return known;
  const others = profiles?.list.map((row) => ({
    ...row, value: row.value && { ...row.value, library: libraryEdits(row.value.library) }
  }));
  return { contents, edits: JSON.stringify([rest, libraryEdits(library), friends, profiles?.enabled, others]) };
}

export class DeviceStatus {
  at = $state(0);
  error = $state('');
  private failed = $state(false);
  private syncing = $state(false);
  private waiting = $state(false);
  private received?: ProfileCopy;
  private showing?: Timer;
  private grace?: Timer;

  get state(): SyncState {
    if (this.syncing) return 'syncing';
    if (this.failed) return 'failed';
    if (!this.at) return 'first';
    return this.waiting ? 'waiting' : 'current';
  }

  begin(): void {
    const delay = this.state === 'current' ? SHOW_ROUTINE_AFTER : SHOW_AFTER;
    this.showing = setTimeout(() => (this.syncing = true), delay);
  }

  finish(received: ProfileCopy): void {
    this.dispose();
    this.received = received;
    this.at = Date.now();
    this.error = '';
    this.failed = false;
    this.waiting = false;
  }

  fail(reason: unknown, reached: boolean): void {
    this.hideSyncing();
    this.error = errorMessage(reason);
    this.failed = reached;
  }

  // Playback saves a position every few seconds, so only one that stays behind counts as waiting.
  compare(local: ProfileCopy): void {
    if (!this.received) return;
    if (this.received.contents === local.contents) {
      this.stopGrace();
      this.waiting = false;
    } else if (this.received.edits !== local.edits) {
      this.waiting = true;
    } else {
      this.grace ??= setTimeout(() => (this.waiting = true), POSITION_GRACE);
    }
  }

  private hideSyncing(): void {
    clearTimeout(this.showing);
    this.syncing = false;
  }

  private stopGrace(): void {
    clearTimeout(this.grace);
    this.grace = undefined;
  }

  dispose(): void {
    this.hideSyncing();
    this.stopGrace();
  }
}

export function syncTime(at: number): string {
  const date = new Date(at);
  if (date.toDateString() !== new Date().toDateString()) return date.toLocaleString();
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function syncSummary(devices: Summarized[]): string {
  const behind = devices.filter(({ status }) => status.state !== 'current').map(({ name }) => name);
  if (behind.length) return 'Not up to date yet: ' + new Intl.ListFormat('en').format(behind);
  if (!devices.some(({ offline, status }) => offline || status.error)) return 'All devices are up to date';
  return 'All devices were up to date at ' + syncTime(Math.min(...devices.map(({ status }) => status.at)));
}
