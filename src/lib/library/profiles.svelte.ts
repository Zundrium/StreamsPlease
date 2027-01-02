import {
  cleanProfileName, readLibraryState, readProfiles, removeLibrary, saveLibrary, saveProfiles,
  type LibraryState, type SavedProfiles
} from '$lib/library/local-storage';
import { MAIN_PROFILE, MAX_PROFILES, type LibraryProfile, type ProfileChoices } from '$lib/library/profile-types';
import type { LibraryStore } from '$lib/library/store.svelte';
import type { LibraryEntry } from '$lib/library/types';
import { deepEqual } from '$lib/shared/equality';
import type { SocialSession } from '$lib/social/session.svelte';
import { profileToken } from '$lib/sync/profile-format';

type Options = {
  library: LibraryStore;
  social: Pick<SocialSession, 'displayName' | 'setDisplayName'>;
  onSwitch: () => void;
};
export type SharedProfile = LibraryProfile & { library: LibraryEntry[] };
export type SharedProfiles = { enabled: boolean; list: SharedProfile[] };

const MAIN_COLOR = '#1d4ed8';
export const PROFILE_COLORS = [
  '#be123c', '#c2410c', '#a16207', '#4d7c0f', '#15803d', '#0f766e',
  '#0369a1', '#4338ca', '#7e22ce', '#a21caf', '#be185d'
];

function pickColor(used: string[]): string {
  const unused = PROFILE_COLORS.filter((color) => !used.includes(color));
  const colors = unused.length ? unused : PROFILE_COLORS;
  return colors[crypto.getRandomValues(new Uint8Array(1))[0] % colors.length];
}

function requireName(name: string): string {
  const clean = cleanProfileName(name);
  if (!clean) throw new Error('Enter a name for this profile.');
  return clean;
}

function settled({ enabled, active, others }: SavedProfiles): SavedProfiles {
  const known = enabled && others.some(({ id }) => id === active);
  const sorted = others.toSorted((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  return { enabled, active: known ? active : MAIN_PROFILE, others: sorted };
}

export class LibraryProfiles implements ProfileChoices {
  private readonly options: Options;
  private readonly parked = new Map<string, LibraryState>();
  private readonly listed: boolean;
  private saved = $state.raw<SavedProfiles>({ enabled: false, active: MAIN_PROFILE, others: [] });
  readonly enabled = $derived.by(() => this.saved.enabled);
  readonly profiles = $derived.by((): LibraryProfile[] => [
    { id: MAIN_PROFILE, name: this.options.social.displayName || 'Viewer', color: MAIN_COLOR }, ...this.saved.others
  ]);
  readonly active = $derived.by(() => this.profiles.find(({ id }) => id === this.saved.active) ?? this.profiles[0]);

  constructor(options: Options) {
    this.options = options;
    const { saved, stored } = readProfiles();
    this.listed = stored;
    this.saved = settled(saved);
    this.open(this.saved.active);
  }

  get alias(): { name: string; rename: (name: string) => void } | undefined {
    const { id, name } = this.active;
    return id === MAIN_PROFILE ? undefined : { name, rename: (next) => this.rename(id, next) };
  }

  get valid(): boolean {
    return this.profiles.every(({ id }) => this.state(id).valid);
  }

  get stored(): boolean {
    return this.state(MAIN_PROFILE).stored;
  }

  get main(): LibraryEntry[] {
    return this.state(MAIN_PROFILE).entries;
  }

  get shared(): SharedProfiles {
    const { enabled, others } = this.saved;
    return { enabled, list: others.map((profile) => ({ ...profile, library: this.state(profile.id).entries })) };
  }

  setEnabled(enabled: boolean): void {
    if (enabled !== this.enabled) this.update({ ...this.saved, enabled });
  }

  create(name: string): LibraryProfile {
    const { profiles, saved } = this;
    if (profiles.length >= MAX_PROFILES) throw new Error(`You can have up to ${MAX_PROFILES} profiles.`);
    const profile = { id: profileToken(), name: requireName(name), color: pickColor(profiles.map(({ color }) => color)) };
    this.update({ ...saved, others: [...saved.others, profile] });
    return profile;
  }

  rename(id: string, name: string): void {
    const clean = requireName(name);
    if (id === MAIN_PROFILE) return this.options.social.setDisplayName(clean);
    const others = this.saved.others.map((profile) => profile.id === id ? { ...profile, name: clean } : profile);
    this.update({ ...this.saved, others });
  }

  remove(id: string): void {
    if (id === MAIN_PROFILE) throw new Error('The main profile cannot be removed.');
    this.update({ ...this.saved, others: this.saved.others.filter((profile) => profile.id !== id) });
    this.forget(id);
  }

  select(id: string): void {
    if (this.enabled && id !== this.active.id && this.profiles.some((profile) => profile.id === id)) {
      this.update({ ...this.saved, active: id });
    }
  }

  applyShared(main: LibraryEntry[], shared?: SharedProfiles): void {
    this.replace(MAIN_PROFILE, main);
    if (!shared) return;
    for (const { id, library } of shared.list) this.replace(id, library);
    const others = shared.list.map(({ id, name, color }) => ({ id, name, color }));
    const removed = this.saved.others.filter(({ id }) => !others.some((profile) => profile.id === id));
    const next = settled({ enabled: shared.enabled, active: this.saved.active, others });
    if (!deepEqual(next, this.saved)) this.update(next);
    for (const { id } of removed) this.forget(id);
  }

  recover(main: LibraryEntry[], shared?: SharedProfiles): void {
    this.restore(MAIN_PROFILE, main);
    if (!shared) return;
    if (!this.listed) this.recoverList(shared);
    for (const { id, library } of shared.list) {
      if (this.profiles.some((profile) => profile.id === id)) this.restore(id, library);
    }
  }

  private recoverList(shared: SharedProfiles): void {
    const { enabled, active, others } = this.saved;
    const lost = shared.list.filter(({ id }) => !others.some((profile) => profile.id === id));
    const found = lost.map(({ id, name, color }) => ({ id, name, color }));
    this.update({ enabled: enabled || shared.enabled, active, others: [...others, ...found] });
  }

  private restore(id: string, entries: LibraryEntry[]): void {
    if (entries.length && !this.state(id).stored) this.replace(id, entries);
  }

  private state(id: string): LibraryState {
    const { library } = this.options;
    if (id === library.profile) return library.state;
    const state = this.parked.get(id) ?? readLibraryState(undefined, id);
    this.parked.set(id, state);
    return state;
  }

  private replace(id: string, entries: LibraryEntry[]): void {
    const { library } = this.options;
    if (deepEqual(entries, this.state(id).entries)) return;
    if (id === library.profile) return library.applyProfile(entries);
    if (!saveLibrary(entries, undefined, id)) throw new Error('Cannot save the synced library on this device.');
    this.parked.set(id, { entries, valid: true, stored: true });
  }

  private update(next: SavedProfiles): void {
    const saved = settled(next);
    if (!saveProfiles(saved)) throw new Error('The profiles could not be saved on this device. Check available storage.');
    if (saved.active !== this.options.library.profile) this.options.onSwitch();
    this.open(saved.active);
    this.saved = saved;
  }

  private open(id: string): void {
    const { library } = this.options;
    if (id === library.profile) return;
    const next = this.state(id);
    this.parked.set(library.profile, library.state);
    this.parked.delete(id);
    library.open(id, next);
  }

  private forget(id: string): void {
    this.parked.delete(id);
    removeLibrary(id);
  }
}
