import { onDestroy, untrack } from 'svelte';
import { callBackend } from '$lib/backend/invoke';
import type { LibraryProfiles } from '$lib/library/profiles.svelte';
import { createRoomChannel } from '$lib/room/transport';
import type { RatingsStore } from '$lib/ratings/store.svelte';
import { loadSettings, readSettings, saveSettings, SETTINGS_SAVED, type AppSettings } from '$lib/settings/preferences';
import type { SocialSession } from '$lib/social/session.svelte';
import { syncJournal } from '$lib/sync/journal';
import { materializeProfile, profilePreferences, type ProfileData, type ProfileDocument } from '$lib/sync/profile';
import { DEVICE_REFRESH_MS, DeviceHandoff, HANDOFF_HEARTBEAT_MS, type HandoffOptions } from '$lib/sync/handoff.svelte';
import { ProfileSync, setProfileSync } from '$lib/sync/session.svelte';
import type { Friend } from '$lib/social/types';
import type { LinkedDevice } from '$lib/sync/types';

type Stores = {
  profiles: LibraryProfiles;
  ratings: RatingsStore;
  social: SocialSession;
  refresh: (settings: AppSettings) => void;
  onFriends: (friends: Friend[]) => void;
};
type Devices = Omit<HandoffOptions, 'call' | 'onError'> & { onLinked: (device: LinkedDevice) => void };
type Services = { sync: ProfileSync; handoff: DeviceHandoff };

function different(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

function snapshot({ profiles, ratings, social }: Stores, sync: ProfileSync): ProfileData {
  if (!ratings.ready) throw new Error('Your local ratings profile is unavailable.');
  if (!profiles.valid) throw new Error('Check your local library before syncing. The profile file is unchanged.');
  const settings = readSettings();
  if (!settings) throw new Error('Cannot read local preferences. The profile file is unchanged.');
  return {
    library: profiles.main, profiles: profiles.shared, ratings: ratings.ratings,
    preferences: profilePreferences(settings, ratings.prompt),
    friends: sync.link?.devices ? social.shared : undefined
  };
}

function recover({ profiles, ratings }: Stores, previous: ProfileDocument): void {
  if (profiles.stored && ratings.stored && !previous.profiles) return;
  const data = materializeProfile(previous, []);
  profiles.recover(data.library, data.profiles);
  if (!ratings.stored && (data.ratings.length || !data.preferences.prompt)) {
    ratings.applyProfile({ prompt: data.preferences.prompt, ratings: data.ratings });
  }
}

function apply({ profiles, ratings, social, refresh, onFriends }: Stores, data: ProfileData, sync: ProfileSync): void {
  const { prompt, ...preferences } = data.preferences;
  profiles.applyShared(data.library, data.profiles);
  if (prompt !== ratings.prompt || different(data.ratings, ratings.ratings)) {
    ratings.applyProfile({ prompt, ratings: data.ratings });
  }
  if (different(data.preferences, profilePreferences(loadSettings(), prompt))) {
    if (!saveSettings(preferences)) throw new Error('Cannot save the synced preferences on this device.');
    if (preferences.roomDisplayName) social.name = preferences.roomDisplayName;
    refresh(loadSettings());
  }
  if (sync.link?.devices && social.id) onFriends(data.friends ?? []);
}

function createServices(stores: Stores, devices: Devices): Services {
  const handoff = new DeviceHandoff({
    ...devices, call: callBackend, onError: (message) => stores.social.notify(message, true)
  });
  const sync: ProfileSync = new ProfileSync({
    call: callBackend, channel: createRoomChannel,
    journal: syncJournal,
    onDeviceEvent: (event) => handoff.handleEvent(event),
    onLinked: devices.onLinked,
    snapshot: () => snapshot(stores, sync),
    recover: (previous) => recover(stores, previous),
    apply: (data) => apply(stores, data, sync)
  });
  return { sync, handoff };
}

function connectHandoff({ sync, handoff }: Services): void {
  $effect(() => {
    const devices = sync.listening ? sync.link?.devices ?? [] : [];
    untrack(() => handoff.connect(devices));
  });
  $effect(() => {
    if (!sync.link?.devices?.length) return;
    const timer = window.setInterval(handoff.tick, handoff.offer?.playing ? 1_000 : HANDOFF_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  });
}

function trackChanges({ profiles, ratings, social }: Stores, sync: ProfileSync): void {
  $effect(() => {
    if (!sync.link) return;
    profiles.main;
    profiles.shared;
    ratings.ratings;
    ratings.prompt;
    social.shared;
    untrack(() => sync.changed());
  });
}

function listen(changed: () => void, update: () => void, visibility: () => void): () => void {
  const timer = window.setInterval(update, DEVICE_REFRESH_MS);
  window.addEventListener(SETTINGS_SAVED, changed);
  window.addEventListener('focus', update);
  window.addEventListener('online', update);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener(SETTINGS_SAVED, changed);
    window.removeEventListener('focus', update);
    window.removeEventListener('online', update);
    document.removeEventListener('visibilitychange', visibility);
  };
}

function refreshOnFocus({ sync, handoff }: Services): () => void {
  const update = () => {
    if (document.hidden) return;
    void sync.sync();
    handoff.refresh();
  };
  const visibility = () => {
    void sync.sync();
    if (!document.hidden) handoff.refresh();
  };
  return listen(() => sync.changed(), update, visibility);
}

function connectStores(stores: Stores, services: Services): void {
  const { ratings, social } = stores;
  const { sync, handoff } = services;
  $effect(() => {
    if (ratings.ready || ratings.loadError || social.profileError) untrack(() => void sync.start());
  });
  connectHandoff(services);
  trackChanges(stores, sync);
  $effect(() => sync.link ? refreshOnFocus(services) : undefined);
  onDestroy(() => {
    sync.dispose();
    handoff.dispose();
  });
}

export function connectProfileSync(
  profiles: LibraryProfiles,
  ratings: RatingsStore,
  social: SocialSession,
  refresh: (settings: AppSettings) => void,
  onFriends: (friends: Friend[]) => void,
  devices: Devices
): Services {
  const stores = { profiles, ratings, social, refresh, onFriends };
  const services = createServices(stores, devices);
  setProfileSync(services.sync);
  connectStores(stores, services);
  return services;
}
