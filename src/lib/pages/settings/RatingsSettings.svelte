<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Download, ExternalLink, Upload } from '@lucide/svelte';
  import { callBackend } from '$lib/backend/invoke';
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Switch } from '$lib/ui/switch';
  import { errorMessage } from '$lib/shared/errors';
  import { exportRatings } from '$lib/ratings/list-transfer';
  import { readMalRatings } from '$lib/ratings/myanimelist';
  import { getRatings } from '$lib/ratings/store.svelte';
  import { SettingsTransfer, type TransferAction } from '$lib/pages/settings/transfer.svelte';
  import { exportMappings, exportSummary, importMappings, importSummary } from '$lib/pages/settings/ratings-transfer';
  import { getTogether } from '$lib/social/context';
  import type { LibraryEntry } from '$lib/library/types';

  let { libraryEntries }: { libraryEntries: LibraryEntry[] } = $props();

  const ratings = getRatings();
  const { social } = getTogether();
  let active = true;
  let fileInput: HTMLInputElement;
  let replace = $state(false);
  const transfer = new SettingsTransfer();
  let busy = $derived(transfer.busy);
  let message = $derived(transfer.result?.kind === 'success' ? transfer.result.description : '');
  let failure = $derived(transfer.result?.kind === 'error' ? transfer.result.description : '');
  let promptError = $state('');
  let query = $state('');
  let limit = $state(20);
  let term = $derived(query.trim().toLowerCase());
  let matches = $derived(term
    ? ratings.ratings.filter((item) => item.title.toLowerCase().includes(term))
    : ratings.ratings);

  onDestroy(() => { active = false; });

  function changePrompt(enabled: boolean): void {
    promptError = '';
    try {
      ratings.setPrompt(enabled);
    } catch (reason) {
      promptError = errorMessage(reason);
    }
  }

  function transferScores(action: TransferAction, task: (current: () => boolean) => Promise<string | undefined>) {
    if (busy || !ratings.ready) return;
    const profileId = social.id;
    const isCurrent = () => active && profileId === social.id;
    return transfer.run(action, () => task(isCurrent));
  }

  function importScores(file: File) {
    return transferScores('import', async (isCurrent) => {
      const { rows, skipped } = await readMalRatings(file);
      if (!isCurrent()) return;
      const mappings = await importMappings(callBackend, rows, [...libraryEntries, ...ratings.ratings], isCurrent);
      if (!isCurrent()) return;
      const result = ratings.importScores(rows, mappings, replace);
      query = '';
      limit = 20;
      return importSummary(result, skipped);
    });
  }

  function exportScores() {
    return transferScores('export', async (isCurrent) => {
      const snapshot = ratings.ratings;
      const mappings = await exportMappings(callBackend, snapshot, libraryEntries, isCurrent);
      if (!isCurrent()) return;
      const rows = exportRatings(snapshot, libraryEntries, mappings);
      if (!rows.length) throw new Error('No MyAnimeList IDs were found. Refresh your library or try again when online.');
      if (!await callBackend('export_mal_ratings', { ratings: rows })) return;
      return exportSummary(rows.length, snapshot.length);
    });
  }
</script>

<SettingsSection
  id="rating-prompt-title" title="Series ratings"
  description="Scores belong to your profile. Other viewers in a room cannot see them."
>
  <div class="self-start rounded-3xl bg-(--bg-elevated) px-5 py-4">
    <div class="flex items-center gap-4">
      <div class="flex-1">
        <label for="rating-prompt" class="text-sm font-semibold">Ask me to rate finished series</label>
        <p id="rating-prompt-help" class="mt-1 text-xs leading-5 text-(--text)/60">
          You can always rate a series from its card or details page.
        </p>
      </div>
      <Switch
        id="rating-prompt" aria-describedby="rating-prompt-help"
        checked={ratings.prompt} disabled={!ratings.ready} onCheckedChange={changePrompt}
      />
    </div>
    {#if ratings.loadError || social.profileError || promptError}
      <p class="mt-2 text-sm text-destructive" role="alert">{ratings.loadError || social.profileError || promptError}</p>
    {/if}
  </div>
</SettingsSection>

<SettingsSection
  id="rating-transfer-title" title="MyAnimeList"
  description="Choose Anime List on MyAnimeList’s export page. Import the .xml or .xml.gz file here. Only rated entries are imported. Your watch history stays as it is."
>
  <div class="self-start overflow-hidden rounded-3xl bg-(--bg-elevated)">
    <div class="flex items-center gap-4 px-5 py-4">
      <div class="flex-1">
        <label for="replace-ratings" class="text-sm font-semibold">Replace existing ratings</label>
        <p class="mt-1 text-xs leading-5 text-(--text)/60">Leave off to keep your current scores when importing.</p>
      </div>
      <Switch id="replace-ratings" bind:checked={replace} disabled={!!busy || !ratings.ready} />
    </div>
    <div class="border-t border-(--text)/8 px-5 py-4">
      <a
        href="https://myanimelist.net/panel.php?go=export" target="_blank" rel="noopener noreferrer"
        class="mb-4 inline-flex items-center gap-1.5 rounded text-sm font-medium underline underline-offset-4 hover:text-(--text)/75 focus-visible:outline-2 focus-visible:outline-chart-1"
      >Open MyAnimeList export page <ExternalLink class="size-3.5" /></a>
      <input
        type="file" hidden bind:this={fileInput} accept=".xml,.gz,.xml.gz,application/xml,application/gzip"
        onchange={() => {
          const file = fileInput.files?.[0];
          fileInput.value = '';
          if (file) void importScores(file);
        }}
      />
      <div class="flex flex-wrap gap-2">
        <Button class="gap-2" disabled={!!busy || !ratings.ready} onclick={() => fileInput.click()}>
          <Upload class="size-4" /> {busy === 'import' ? 'Importing…' : 'Import ratings'}
        </Button>
        <Button variant="ghost" class="gap-2" disabled={!!busy || !ratings.ratings.length} onclick={() => void exportScores()}>
          <Download class="size-4" /> {busy === 'export' ? 'Exporting…' : 'Export XML'}
        </Button>
      </div>
      <p class="mt-3 text-xs leading-5 text-(--text)/60">The XML export includes scores and progress for series with a MyAnimeList ID.</p>
      {#if failure}<p class="mt-2 text-sm text-destructive" role="alert">{failure}</p>{/if}
      {#if message}<p class="mt-2 text-sm" role="status">{message}</p>{/if}
    </div>
  </div>
</SettingsSection>

<SettingsSection
  id="your-ratings-title" title="Your ratings"
  description="Select a series to change or clear your score."
>
  <div class="min-w-0">
    {#if ratings.ratings.length}
      <div class="mb-3 flex items-center gap-4">
        <Input
          type="search" aria-label="Search your ratings" placeholder="Search your ratings"
          bind:value={query} oninput={() => (limit = 20)}
        />
        <span class="shrink-0 text-xs tabular-nums text-(--text)/60">{matches.length} of {ratings.ratings.length}</span>
      </div>
      <div class="divide-y divide-(--text)/8 overflow-hidden rounded-3xl bg-(--bg-elevated)">
        {#each matches.slice(0, limit) as rating (rating)}
          <Button variant="surface" class="flex w-full items-center gap-3 px-5 py-3.5 text-left text-sm hover:bg-(--text)/5 focus-visible:outline-offset-[-3px]"
            disabled={!!busy} onclick={() => ratings.open(rating)}
          >
            <span class="min-w-0 flex-1 truncate" title={rating.title}>{rating.title}</span>
            <span class="font-semibold tabular-nums">{rating.score}<span class="text-(--text)/50">/10</span></span>
          </Button>
        {:else}
          <p class="px-5 py-4 text-sm text-(--text)/60">No matching ratings.</p>
        {/each}
      </div>
      {#if matches.length > limit}
        <Button class="mt-3" variant="ghost" onclick={() => (limit += 20)}>Show more</Button>
      {/if}
    {:else}
      <p class="rounded-3xl bg-(--bg-elevated) px-5 py-4 text-sm text-(--text)/60">Your first rating will appear here.</p>
    {/if}
  </div>
</SettingsSection>
