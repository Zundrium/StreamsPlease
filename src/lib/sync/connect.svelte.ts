import { onDestroy, untrack } from 'svelte';
import { callBackend } from '$lib/backend';
import type { LibraryStore } from '$lib/library-store.svelte';
import { createRoomChannel } from '$lib/room/transport';
import type { RatingsStore } from '$lib/ratings/store.svelte';
import { loadSettings, readSettings, saveSettings, SETTINGS_SAVED, type AppSettings } from '$lib/settings';
import type { SocialSession } from '$lib/social/session.svelte';
import { syncJournal } from '$lib/sync/journal';
import { materializeProfile, profilePreferences } from '$lib/sync/profile';
import { DeviceHandoff } from '$lib/sync/handoff.svelte';
import { ProfileSync, setProfileSync } from '$lib/sync/session.svelte';

function different(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

export function connectProfileSync(
  library: LibraryStore,
  ratings: RatingsStore,
  social: SocialSession,
  refresh: (settings: AppSettings) => void,
  onPause: () => void
): { sync: ProfileSync; handoff: DeviceHandoff } {
  const handoff = new DeviceHandoff({
    call: callBackend, onPause, onError: (message) => social.notify(message, true)
  });
  const sync = new ProfileSync({
    call: callBackend,
    channel: createRoomChannel,
    journal: syncJournal,
    onDeviceEvent: (event) => handoff.handleEvent(event),
    snapshot: () => {
      if (!ratings.ready) throw new Error('Your local ratings profile is unavailable.');
      if (!library.valid) throw new Error('Check your local library before syncing. The profile file is unchanged.');
      const settings = readSettings();
      if (!settings) throw new Error('Cannot read local preferences. The profile file is unchanged.');
      return {
        library: library.entries, ratings: ratings.ratings,
        preferences: profilePreferences(settings, ratings.prompt)
      };
    },
    recover: (previous) => {
      if (library.stored && ratings.stored) return;
      const data = materializeProfile(previous, []);
      if (!library.stored && data.library.length) library.applyProfile(data.library);
      if (!ratings.stored && (data.ratings.length || !data.preferences.prompt)) {
        ratings.applyProfile({ prompt: data.preferences.prompt, ratings: data.ratings });
      }
    },
    apply: (data) => {
      const { prompt, ...preferences } = data.preferences;
      if (different(data.library, library.entries)) library.applyProfile(data.library);
      if (prompt !== ratings.prompt || different(data.ratings, ratings.ratings)) {
        ratings.applyProfile({ prompt, ratings: data.ratings });
      }
      if (different(data.preferences, profilePreferences(loadSettings(), prompt))) {
        if (!saveSettings(preferences)) throw new Error('Cannot save the synced preferences on this device.');
        if (preferences.roomDisplayName) social.name = preferences.roomDisplayName;
        refresh(loadSettings());
      }
    }
  });
  setProfileSync(sync);
  $effect(() => {
    if (ratings.ready || ratings.loadError || social.profileError) untrack(() => void sync.start());
  });
  $effect(() => {
    const devices = sync.listening ? sync.link?.devices ?? [] : [];
    untrack(() => handoff.connect(devices));
  });
  $effect(() => {
    if (!handoff.offer?.playing) return;
    const timer = window.setInterval(handoff.tick, 1_000);
    return () => window.clearInterval(timer);
  });
  $effect(() => {
    if (!sync.link) return;
    library.entries;
    ratings.ratings;
    ratings.prompt;
    untrack(() => sync.changed());
  });
  $effect(() => {
    if (!sync.link) return;
    const changed = () => sync.changed();
    const update = () => {
      if (document.hidden) return;
      void sync.sync();
      handoff.refresh();
    };
    const visibility = () => {
      void sync.sync();
      if (!document.hidden) handoff.refresh();
    };
    const timer = window.setInterval(update, 60_000);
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
  });
  onDestroy(() => {
    sync.dispose();
    handoff.dispose();
  });
  return { sync, handoff };
}
