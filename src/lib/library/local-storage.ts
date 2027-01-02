import type { LibraryEntry } from '$lib/library/types';
import { isRecord } from '$lib/shared/guards';
import { writeLocalData } from '$lib/shared/local-data';
import { normalizeLibraryEntries } from '$lib/library/merge';
import { MAIN_PROFILE, MAX_PROFILE_NAME, type LibraryProfile } from '$lib/library/profile-types';

const STORAGE_KEY = 'streamsplease.library.v2';
const PROFILES_KEY = 'streamsplease.library-profiles.v1';
const PROFILE_ID = /^[0-9a-f]{32}$/;
const UNSAFE_TEXT = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu;

export type LibraryState = { entries: LibraryEntry[]; valid: boolean; stored: boolean };
export type SavedProfiles = { enabled: boolean; active: string; others: LibraryProfile[] };

function libraryKey(profile: string): string {
  return profile === MAIN_PROFILE ? STORAGE_KEY : STORAGE_KEY + '.' + profile;
}

export function readLibraryState(storage?: Storage, profile = MAIN_PROFILE): LibraryState {
  try {
    const source = (storage ?? window.localStorage).getItem(libraryKey(profile));
    if (source === null) return { entries: [], valid: true, stored: false };
    const raw: unknown = JSON.parse(source);
    if (!Array.isArray(raw)) return { entries: [], valid: false, stored: true };
    const entries = normalizeLibraryEntries(raw);
    return { entries, valid: entries.length === raw.length, stored: true };
  } catch {
    return { entries: [], valid: false, stored: false };
  }
}

function save(key: string, value: unknown, storage = window.localStorage): boolean {
  try {
    writeLocalData(storage, key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function saveLibrary(entries: LibraryEntry[], storage?: Storage, profile = MAIN_PROFILE): boolean {
  return save(libraryKey(profile), entries, storage);
}

export function removeLibrary(profile: string): void {
  if (profile !== MAIN_PROFILE) window.localStorage.removeItem(libraryKey(profile));
}

export function cleanProfileName(name: string): string {
  const text = name.replace(UNSAFE_TEXT, ' ').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, MAX_PROFILE_NAME).join('').trim();
}

export function parseLibraryProfile(value: unknown): LibraryProfile | undefined {
  if (!isRecord(value)) return;
  const { id, name, color } = value;
  if (typeof id !== 'string' || !PROFILE_ID.test(id)) return;
  if (typeof name !== 'string' || !name || cleanProfileName(name) !== name) return;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/.test(color)) return;
  return { id, name, color };
}

function parseSavedProfiles(value: unknown): { saved: SavedProfiles; stored: boolean } | undefined {
  if (!isRecord(value) || !Array.isArray(value.others)) return;
  const others = value.others.flatMap((row) => parseLibraryProfile(row) ?? []);
  const active = typeof value.active === 'string' ? value.active : MAIN_PROFILE;
  return { saved: { enabled: value.enabled === true, active, others }, stored: others.length === value.others.length };
}

export function readProfiles(): { saved: SavedProfiles; stored: boolean } {
  const missing = { saved: { enabled: false, active: MAIN_PROFILE, others: [] }, stored: false };
  try {
    return parseSavedProfiles(JSON.parse(window.localStorage.getItem(PROFILES_KEY) ?? 'null')) ?? missing;
  } catch {
    return missing;
  }
}

export function saveProfiles(profiles: SavedProfiles): boolean {
  return save(PROFILES_KEY, profiles);
}
