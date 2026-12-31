import { isTauri } from '$lib/backend/invoke';
import { subtitleLanguagePreference } from '$lib/player/mpv/options';
import { loadSettings, orderedProviders, savedProviderOrder, saveSettings, type AppSettings } from '$lib/settings/preferences';
import type { PlaybackQuality, SubtitleLanguage } from '$lib/settings/types';
import type { ConfiguredProvider, TorrentProviderPreference } from '$lib/torrent/types';
import { supports } from '$lib/torrent/page-owner';
import type { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';

export class PlaybackPreferences {
  private readonly engine: EpisodeEngine;
  private readonly configured: () => readonly ConfiguredProvider[];
  private readonly onProvidersChanged: () => void;
  private saved = $state<TorrentProviderPreference[]>([]);
  quality = $state<PlaybackQuality>('1080');
  language = $state<SubtitleLanguage>('en');
  readonly providers = $derived.by(() => orderedProviders(this.saved, this.configured()));
  readonly enabled = $derived(this.providers.filter(({ enabled }) => enabled));
  readonly archive = $derived(this.enabled.some((provider) =>
    provider.category === 'anime' && supports(provider, 'archive')));

  constructor(
    engine: EpisodeEngine, configured: () => readonly ConfiguredProvider[], onProvidersChanged: () => void
  ) {
    this.engine = engine;
    this.configured = configured;
    this.onProvidersChanged = onProvidersChanged;
    this.apply(loadSettings());
  }

  apply = (settings: AppSettings) => {
    this.quality = settings.preferredQuality;
    this.language = settings.preferredSubtitleLanguage;
    this.saved = settings.torrentProviders;
  };

  setProviders = (providers: TorrentProviderPreference[]) => {
    this.saved = savedProviderOrder(this.saved, providers);
    saveSettings({ torrentProviders: this.saved });
    this.onProvidersChanged();
  };

  setQuality = (quality: PlaybackQuality) => {
    this.quality = quality;
    saveSettings({ preferredQuality: quality, preferredSubtitleLanguage: this.language });
  };

  setLanguage = (language: SubtitleLanguage) => {
    this.language = language;
    saveSettings({ preferredQuality: this.quality, preferredSubtitleLanguage: language });
    if (!isTauri() || !this.engine.mpv.ready) return;
    void this.engine.mpv.run(player => player.setSubtitleLanguages(subtitleLanguagePreference(language)))
      .catch(() => undefined);
  };
}
