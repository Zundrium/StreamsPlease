import { isRecord } from '$lib/shared/guards';
import { cleanDisplayName } from '$lib/room/protocol';
import type { PlaybackQuality, SubtitleLanguage } from '$lib/settings/types';
import type { ConfiguredProvider, TorrentProviderId, TorrentProviderPreference } from '$lib/torrent/types';

const STORAGE_KEY = 'streamsplease.settings.v1';

export const CATALOG_PROVIDERS = [
  { id: 'anilist', label: 'AniList' },
  { id: 'myanimelist', label: 'MyAnimeList (official)' },
  { id: 'jikan', label: 'MyAnimeList (Jikan)' },
  { id: 'kitsu', label: 'Kitsu' }
] as const;

export type CatalogProviderId = (typeof CATALOG_PROVIDERS)[number]['id'];

export interface AppSettings {
  preferredQuality: PlaybackQuality;
  preferHdr: boolean;
  preferredSubtitleLanguage: SubtitleLanguage;
  useAniSkip: boolean;
  catalogProviderOrder: CatalogProviderId[];
  torrentProviders: TorrentProviderPreference[];
  myAnimeListClientId?: string;
  roomDisplayName?: string;
  startOnline?: boolean;
  shareActivity?: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  preferredQuality: '1080',
  preferHdr: true,
  preferredSubtitleLanguage: 'en',
  useAniSkip: true,
  catalogProviderOrder: CATALOG_PROVIDERS.map((provider) => provider.id),
  torrentProviders: []
};

function torrentPreference(value: unknown): TorrentProviderPreference | undefined {
  if (!isRecord(value)) return;
  const { id, enabled } = value;
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id) || typeof enabled !== 'boolean') return;
  return { id, enabled };
}

export function normalizeTorrentProviders(value: unknown): TorrentProviderPreference[] {
  const result = new Map<TorrentProviderId, TorrentProviderPreference>();
  for (const item of Array.isArray(value) ? value : []) {
    const preference = torrentPreference(item);
    if (preference && !result.has(preference.id)) result.set(preference.id, preference);
  }
  return [...result.values()];
}

export function orderedProviders(
  saved: readonly TorrentProviderPreference[], configured: readonly ConfiguredProvider[]
): ConfiguredProvider[] {
  const known = new Map(configured.map((provider) => [provider.id, provider]));
  const chosen = saved.flatMap(({ id, enabled }) => {
    const provider = known.get(id);
    known.delete(id);
    return provider ? [{ ...provider, enabled }] : [];
  });
  return [...chosen, ...known.values()];
}

export function savedProviderOrder(
  saved: readonly TorrentProviderPreference[], ordered: readonly TorrentProviderPreference[]
): TorrentProviderPreference[] {
  const next = ordered.map(({ id, enabled }) => ({ id, enabled }));
  const configured = new Set(next.map(({ id }) => id));
  const kept = saved.flatMap((preference) => configured.has(preference.id) ? next.shift() ?? [] : preference);
  return [...kept, ...next];
}

export function normalizeMyAnimeListClientId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clientId = value.trim();
  return /^[A-Za-z0-9_-]{8,128}$/.test(clientId) ? clientId : undefined;
}

export function normalizeRoomDisplayName(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? cleanDisplayName(value) : undefined;
}

export function normalizeCatalogProviderOrder(value: unknown): CatalogProviderId[] {
  const known = new Set<string>(CATALOG_PROVIDERS.map((provider) => provider.id));
  const selected = Array.isArray(value)
    ? value.filter((provider): provider is CatalogProviderId =>
      typeof provider === 'string' && known.has(provider))
    : [];
  return [...new Set(selected), ...DEFAULT_SETTINGS.catalogProviderOrder.filter((provider) => !selected.includes(provider))];
}

function playbackQuality(value: unknown): PlaybackQuality {
  return value === '480' || value === '720' || value === '1080' ? value : DEFAULT_SETTINGS.preferredQuality;
}

function subtitleLanguage(value: unknown): SubtitleLanguage {
  return value === 'en' || value === 'ja' || value === 'nl' ? value : DEFAULT_SETTINGS.preferredSubtitleLanguage;
}

function socialPreferences(settings: Record<string, unknown>) {
  const roomDisplayName = normalizeRoomDisplayName(settings.roomDisplayName);
  return {
    ...(roomDisplayName ? { roomDisplayName } : {}),
    ...(settings.startOnline === false ? { startOnline: false } : {}),
    ...(settings.shareActivity === true ? { shareActivity: true } : {})
  };
}

export function normalizeSettings(value: unknown): AppSettings {
  const settings = isRecord(value) ? value : {};
  const myAnimeListClientId = normalizeMyAnimeListClientId(settings.myAnimeListClientId);
  return {
    preferredQuality: playbackQuality(settings.preferredQuality),
    preferHdr: typeof settings.preferHdr === 'boolean' ? settings.preferHdr : DEFAULT_SETTINGS.preferHdr,
    preferredSubtitleLanguage: subtitleLanguage(settings.preferredSubtitleLanguage),
    catalogProviderOrder: normalizeCatalogProviderOrder(settings.catalogProviderOrder),
    torrentProviders: normalizeTorrentProviders(settings.torrentProviders),
    useAniSkip: settings.useAniSkip === undefined ? DEFAULT_SETTINGS.useAniSkip : settings.useAniSkip === true,
    ...(myAnimeListClientId ? { myAnimeListClientId } : {}),
    ...socialPreferences(settings)
  };
}

export function readSettings(): AppSettings | undefined {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    return isRecord(raw) ? normalizeSettings(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function loadSettings(): AppSettings {
  return readSettings() ?? normalizeSettings({});
}

export const SETTINGS_SAVED = 'streamsplease:settings-saved';

export function saveSettings(settings: Partial<AppSettings>): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeSettings({ ...loadSettings(), ...settings })));
    window.dispatchEvent?.(new Event(SETTINGS_SAVED));
    return true;
  } catch {
    return false;
  }
}
