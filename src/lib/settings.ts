import { isRecord } from '$lib/catalog/guards';
import { cleanDisplayName } from '$lib/room/protocol';
import type { PlaybackQuality, SubtitleLanguage, TorrentProviderId, TorrentProviderPreference } from '$lib/types';

const STORAGE_KEY = 'streamsplease.settings.v1';

export const CATALOG_PROVIDERS = [
  { id: 'anilist', label: 'AniList' },
  { id: 'myanimelist', label: 'MyAnimeList (official)' },
  { id: 'jikan', label: 'MyAnimeList (Jikan)' },
  { id: 'kitsu', label: 'Kitsu' }
] as const;

export type CatalogProviderId = (typeof CATALOG_PROVIDERS)[number]['id'];

export const TORRENT_PROVIDERS = {
  subsplease: { label: 'SubsPlease', description: 'Series archive and weekly releases' },
  nyaa: { label: 'Nyaa.si', description: 'English-translated anime and season packs' }
} satisfies Record<TorrentProviderId, { label: string; description: string }>;

export interface AppSettings {
  preferredQuality: PlaybackQuality;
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
  preferredSubtitleLanguage: 'en',
  useAniSkip: true,
  catalogProviderOrder: CATALOG_PROVIDERS.map((provider) => provider.id),
  torrentProviders: [{ id: 'subsplease', enabled: true }, { id: 'nyaa', enabled: true }]
};

export function normalizeTorrentProviders(value: unknown): TorrentProviderPreference[] {
  const result: TorrentProviderPreference[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isRecord(item)) continue;
      const { id, enabled } = item;
      if ((id !== 'subsplease' && id !== 'nyaa') || typeof enabled !== 'boolean'
        || result.some((provider) => provider.id === id)) continue;
      result.push({ id, enabled });
    }
  }
  for (const provider of DEFAULT_SETTINGS.torrentProviders) {
    if (!result.some(({ id }) => id === provider.id)) result.push({ ...provider });
  }
  return result;
}

export function enabledTorrentProviders(providers: readonly TorrentProviderPreference[]): TorrentProviderId[] {
  return providers.filter(({ enabled }) => enabled).map(({ id }) => id);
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

export function normalizeSettings(value: unknown): AppSettings {
  const settings = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<AppSettings>
    : {};
  const preferredQuality = settings.preferredQuality;
  const preferredSubtitleLanguage = settings.preferredSubtitleLanguage;
  const myAnimeListClientId = normalizeMyAnimeListClientId(settings.myAnimeListClientId);
  const roomDisplayName = normalizeRoomDisplayName(settings.roomDisplayName);
  return {
    preferredQuality:
      preferredQuality === '480' || preferredQuality === '720' || preferredQuality === '1080'
        ? preferredQuality
        : DEFAULT_SETTINGS.preferredQuality,
    preferredSubtitleLanguage:
      preferredSubtitleLanguage === 'en' ||
      preferredSubtitleLanguage === 'ja' ||
      preferredSubtitleLanguage === 'nl'
        ? preferredSubtitleLanguage
        : DEFAULT_SETTINGS.preferredSubtitleLanguage,
    catalogProviderOrder: normalizeCatalogProviderOrder(settings.catalogProviderOrder),
    torrentProviders: normalizeTorrentProviders(settings.torrentProviders),
    useAniSkip: settings.useAniSkip === undefined ? DEFAULT_SETTINGS.useAniSkip : settings.useAniSkip === true,
    ...(myAnimeListClientId ? { myAnimeListClientId } : {}),
    ...(roomDisplayName ? { roomDisplayName } : {}),
    ...(settings.startOnline === false ? { startOnline: false } : {}),
    ...(settings.shareActivity === true ? { shareActivity: true } : {})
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
