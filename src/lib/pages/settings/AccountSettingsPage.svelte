<script lang="ts">
  import { onMount } from 'svelte';
  import ChoiceGroup from '$lib/ui/choice-group/ChoiceGroup.svelte';
  import { AlertCircle, Check, ChevronDown, ChevronUp, Download, Upload } from '@lucide/svelte';
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import SettingsLayout from '$lib/pages/settings/SettingsLayout.svelte';
  import HdrSettings from '$lib/pages/settings/HdrSettings.svelte';
  import type { HdrDisplay } from '$lib/settings/hdr.svelte';
  import ProfileSettings from '$lib/social/components/ProfileSettings.svelte';
  import RatingsSettings from '$lib/pages/settings/RatingsSettings.svelte';
  import LibraryProfiles from '$lib/pages/settings/LibraryProfiles.svelte';
  import UpdateSettings from '$lib/pages/settings/UpdateSettings.svelte';
  import SeedingSettingsPanel from '$lib/pages/settings/SeedingSettingsPanel.svelte';
  import ProviderConfiguration from '$lib/pages/settings/ProviderConfiguration.svelte';
  import TorrentProviderSettings from '$lib/pages/settings/TorrentProviderSettings.svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/ui/alert';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Switch } from '$lib/ui/switch';
  import { SettingsTransfer, libraryTransferTitle } from '$lib/pages/settings/transfer.svelte';
  import { createLibraryExport, parseLibraryExport } from '$lib/library/backup';
  import { readLibraryFile, writeLibraryFile } from '$lib/library/file-transfer';
  import {
    CATALOG_PROVIDERS,
    loadSettings,
    SETTINGS_SAVED,
    normalizeMyAnimeListClientId,
    saveSettings,
    type CatalogProviderId
  } from '$lib/settings/preferences';
  import type { ProfileChoices } from '$lib/library/profile-types';
  import type { LibraryBackupEntry, LibraryEntry } from '$lib/library/types';
  import type { PlaybackQuality, SubtitleLanguage } from '$lib/settings/types';
  import type { ConfiguredProvider, TorrentProviderPreference } from '$lib/torrent/types';

  let {
    appVersion,
    onCheckForUpdate,
    preferredQuality,
    display,
    preferHdr,
    onHdrChange,
    preferredSubtitleLanguage,
    torrentProviders,
    onTorrentProvidersChange,
    libraryEntries,
    onQualityChange,
    onSubtitleLanguageChange,
    onLibraryImport,
    openProviders = false,
    profiles,
    openProfiles = false,
    onOpenConsumed = () => undefined
  }: {
    appVersion?: string;
    onCheckForUpdate: () => Promise<boolean>;
    preferredQuality: PlaybackQuality;
    display: HdrDisplay;
    preferHdr: boolean;
    onHdrChange: (enabled: boolean) => void;
    preferredSubtitleLanguage: SubtitleLanguage;
    torrentProviders: ConfiguredProvider[];
    onTorrentProvidersChange: (providers: TorrentProviderPreference[]) => void;
    libraryEntries: LibraryEntry[];
    onQualityChange: (quality: PlaybackQuality) => void;
    onSubtitleLanguageChange: (language: SubtitleLanguage) => void;
    onLibraryImport: (entries: LibraryBackupEntry[]) => Promise<{ failed: string[] }>;
    openProviders?: boolean;
    profiles: ProfileChoices;
    openProfiles?: boolean;
    onOpenConsumed?: () => void;
  } = $props();

  const qualities = [
    { value: '480', label: '480p', description: 'Data saver' },
    { value: '720', label: '720p', description: 'Balanced' },
    { value: '1080', label: '1080p', description: 'Full HD' }
  ] as const;

  const subtitleLanguages = [
    { value: 'en', label: 'English', description: 'Default fallback language' },
    { value: 'ja', label: 'Japanese', description: 'Prefer Japanese captions' },
    { value: 'nl', label: 'Dutch', description: 'Prefer Dutch captions' }
  ] as const;

  const transfer = new SettingsTransfer();
  let transferOperation = $derived(transfer.busy);
  let transferStatus = $derived(transfer.result);
  let catalogProviderOrder = $state<CatalogProviderId[]>(loadSettings().catalogProviderOrder);
  let catalogProviderStatus = $state('');
  let myAnimeListClientId = $state(loadSettings().myAnimeListClientId ?? '');
  let myAnimeListClientIdStatus = $state('');
  let useAniSkip = $state(loadSettings().useAniSkip);

  onMount(() => onOpenConsumed());

  $effect(() => {
    const refresh = () => { catalogProviderOrder = loadSettings().catalogProviderOrder; };
    window.addEventListener(SETTINGS_SAVED, refresh);
    return () => window.removeEventListener(SETTINGS_SAVED, refresh);
  });

  function moveCatalogProvider(provider: CatalogProviderId, direction: -1 | 1): void {
    const index = catalogProviderOrder.indexOf(provider);
    const destination = index + direction;
    if (index < 0 || destination < 0 || destination >= catalogProviderOrder.length) return;
    const next = [...catalogProviderOrder];
    [next[index], next[destination]] = [next[destination], next[index]];
    catalogProviderOrder = next;
    catalogProviderStatus = `${CATALOG_PROVIDERS.find((item) => item.id === provider)?.label ?? provider} moved to position ${destination + 1}.`;
    saveSettings({ catalogProviderOrder: next });
  }

  function saveMyAnimeListClientId(): void {
    const trimmed = myAnimeListClientId.trim();
    const normalized = normalizeMyAnimeListClientId(trimmed);
    if (trimmed && !normalized) {
      myAnimeListClientIdStatus = 'Enter 8–128 letters, numbers, hyphens, or underscores.';
      return;
    }
    myAnimeListClientId = normalized ?? '';
    saveSettings({ myAnimeListClientId: normalized });
    myAnimeListClientIdStatus = normalized
      ? 'Official MyAnimeList requests are enabled on this device.'
      : 'Official MyAnimeList requests are disabled on this device.';
  }

  function showCount(count: number): string {
    return `${count} ${count === 1 ? 'show' : 'shows'}`;
  }

  function exportLibrary() {
    return transfer.run('export', async () => {
      const exported = await writeLibraryFile(createLibraryExport(libraryEntries));
      if (exported) return `Saved ${showCount(libraryEntries.length)} and their watched progress.`;
    });
  }

  function importLibrary() {
    return transfer.run('import', async () => {
      const source = await readLibraryFile();
      if (source === null) return;
      const entries = parseLibraryExport(source);
      const { failed } = await onLibraryImport(entries);
      if (!failed.length) return `Refreshed and merged ${showCount(entries.length)} into your library.`;
      return `Merged ${showCount(entries.length)} into your library. `
        + `${showCount(failed.length)} could not be refreshed and kept their saved details: ${failed.join(', ')}.`;
    });
  }
</script>

{#snippet playback()}
  <SettingsSection
    id="quality-title" title="Preferred quality"
    description="Choose the resolution to try first within the available releases."
  >
    <ChoiceGroup label="Preferred quality" options={qualities} value={preferredQuality} onSelect={onQualityChange} />
  </SettingsSection>

  <HdrSettings {display} {preferHdr} {onHdrChange} />

  <SettingsSection
    id="subtitle-language-title" title="Preferred episode subtitle language"
    description="Selected automatically for episode tracks when available. English is used when your preference is unavailable."
  >
    <ChoiceGroup
      label="Preferred episode subtitle language" options={subtitleLanguages}
      value={preferredSubtitleLanguage} onSelect={onSubtitleLanguageChange}
    />
  </SettingsSection>

  <SettingsSection
    id="episode-markers-title" title="Opening and ending markers"
    description="Blue marks the opening and gold marks the ending. The player uses chapter times from the video first."
  >
    <div class="flex items-center gap-4 rounded-3xl bg-(--bg-elevated) px-5 py-4">
      <div class="flex-1">
        <label for="use-aniskip" class="text-sm font-semibold">Look up missing markers with AniSkip</label>
        <p id="aniskip-privacy" class="mt-1 text-xs leading-5 text-(--text)/60">
          Sends the MyAnimeList series ID, episode number and runtime to AniSkip. Community timings can vary by release.
        </p>
      </div>
      <Switch
        id="use-aniskip"
        checked={useAniSkip}
        aria-describedby="aniskip-privacy"
        onCheckedChange={(enabled) => {
          useAniSkip = enabled;
          saveSettings({ useAniSkip });
        }}
      />
    </div>
  </SettingsSection>
{/snippet}

{#snippet providers(active: boolean)}
  <ProviderConfiguration {active} focus={openProviders} />
  {#if torrentProviders.length}
    <TorrentProviderSettings providers={torrentProviders} onChange={onTorrentProvidersChange} focus={openProviders} />
  {/if}

  <SettingsSection
    id="myanimelist-client-id-title" title="Official MyAnimeList access"
    description="Use your public MyAnimeList app Client ID for the official catalog API."
  >
    <form class="rounded-3xl bg-(--bg-elevated) p-5" onsubmit={(event) => { event.preventDefault(); saveMyAnimeListClientId(); }}>
      <label for="myanimelist-client-id" class="text-sm font-medium">MyAnimeList Client ID</label>
      <div class="mt-3 flex flex-col gap-3 sm:flex-row">
        <Input
          id="myanimelist-client-id"
          class="h-10 flex-1"
          autocomplete="off"
          spellcheck={false}
          placeholder="Public app identifier"
          bind:value={myAnimeListClientId}
          oninput={() => (myAnimeListClientIdStatus = '')}
          aria-describedby="myanimelist-client-id-help myanimelist-client-id-status"
        />
        <Button type="submit" class="self-start sm:self-auto">Save Client ID</Button>
      </div>
      <p id="myanimelist-client-id-help" class="mt-3 text-xs leading-5 text-(--text)/42">This is a public app identifier, not an OAuth secret. It stays only in this browser’s local settings and is sent only with official MyAnimeList requests.</p>
      <p id="myanimelist-client-id-status" class="mt-2 text-xs text-(--text)/55" aria-live="polite">{myAnimeListClientIdStatus}</p>
    </form>
  </SettingsSection>

  <SettingsSection
    id="catalog-provider-order-title" title="Catalog provider order"
    description="Try providers in this order when new catalog data is needed. Saved results remain available first."
  >
    <ol class="@container overflow-hidden rounded-3xl bg-(--bg-elevated)" aria-label="Catalog provider order">
      {#each catalogProviderOrder as providerId, index (providerId)}
        {@const provider = CATALOG_PROVIDERS.find((item) => item.id === providerId)!}
        <li class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-5 py-4 @min-[19rem]:flex {index ? 'border-t border-(--text)/8' : ''}">
          <span class="grid size-7 shrink-0 place-items-center rounded-full bg-(--text)/5 text-xs font-medium text-(--text)/50" aria-hidden="true">{index + 1}</span>
          <span class="min-w-0 flex-1">
            <strong class="block text-sm">{provider.label}</strong>
            <small class="mt-0.5 block text-(--text)/40">{index === 0 ? 'First choice for new requests' : 'Fallback provider'}</small>
          </span>
          <span class="col-start-2 flex shrink-0 gap-1">
            <Button
              variant="ghost"
              size="icon"
              class="size-9 rounded-full"
              aria-label={`Move ${provider.label} up`}
              title={`Move ${provider.label} up`}
              disabled={index === 0}
              onclick={() => moveCatalogProvider(providerId, -1)}
            ><ChevronUp class="size-4" /></Button>
            <Button
              variant="ghost"
              size="icon"
              class="size-9 rounded-full"
              aria-label={`Move ${provider.label} down`}
              title={`Move ${provider.label} down`}
              disabled={index === catalogProviderOrder.length - 1}
              onclick={() => moveCatalogProvider(providerId, 1)}
            ><ChevronDown class="size-4" /></Button>
          </span>
        </li>
      {/each}
    </ol>
    <p class="sr-only" aria-live="polite">{catalogProviderStatus}</p>
  </SettingsSection>
{/snippet}

{#snippet account(active: boolean)}
  <ProfileSettings />

  <LibraryProfiles {profiles} {active} focus={openProfiles} />

  <SettingsSection
    id="library-data-title" title="Library data"
    description={profiles.enabled
      ? `Back up show IDs and watched progress to a compact JSON file. Export and import only use ${profiles.active.name}’s library.`
      : 'Back up show IDs and your watched progress to a compact JSON file.'}
  >
    <div class="space-y-3">
      <div class="overflow-hidden rounded-3xl bg-(--bg-elevated)">
        <div class="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center">
          <span class="grid size-10 shrink-0 place-items-center rounded-full bg-(--text)/5 text-(--text)/55"><Download class="size-4" /></span>
          <span class="min-w-0 flex-1">
            <strong class="block text-sm">Export library</strong>
            <small class="mt-1 block leading-5 text-(--text)/40">Save show IDs, preferences, and watched progress.</small>
          </span>
          <Button
            variant="ghost"
            class="gap-2 self-start sm:self-auto"
            disabled={transferOperation !== null}
            onclick={() => void exportLibrary()}
          >
            <Download class="size-4" />
            {transferOperation === 'export' ? 'Exporting…' : 'Export JSON'}
          </Button>
        </div>

        <div class="flex flex-col gap-4 border-t border-(--text)/8 px-5 py-5 sm:flex-row sm:items-center">
          <span class="grid size-10 shrink-0 place-items-center rounded-full bg-(--text)/5 text-(--text)/55"><Upload class="size-4" /></span>
          <span class="min-w-0 flex-1">
            <strong class="block text-sm">Import library</strong>
            <small class="mt-1 block leading-5 text-(--text)/40">Refresh show details using your providers, then merge watched progress.</small>
          </span>
          <Button
            variant="ghost"
            class="gap-2 self-start sm:self-auto"
            disabled={transferOperation !== null}
            onclick={() => void importLibrary()}
          >
            <Upload class="size-4" />
            {transferOperation === 'import' ? 'Importing…' : 'Import JSON'}
          </Button>
        </div>
      </div>

      {#if transferStatus}
        <Alert variant={transferStatus.kind === 'error' ? 'destructive' : 'default'}>
          {#if transferStatus.kind === 'error'}<AlertCircle />{:else}<Check />{/if}
          <AlertTitle>{libraryTransferTitle(transferStatus)}</AlertTitle>
          <AlertDescription>{transferStatus.description}</AlertDescription>
        </Alert>
      {/if}
    </div>
  </SettingsSection>

  <UpdateSettings {appVersion} onCheck={onCheckForUpdate} />
{/snippet}

{#snippet ratings()}
  <RatingsSettings {libraryEntries} />
{/snippet}

{#snippet seeding(active: boolean)}
  <SeedingSettingsPanel {active} />
{/snippet}

<SettingsLayout {appVersion} initial={openProviders ? 'providers' : 'account'} {account} {playback} {ratings} {providers} {seeding} />
