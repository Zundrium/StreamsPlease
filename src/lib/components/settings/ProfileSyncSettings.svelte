<script lang="ts">
  import { CloudCheck, FilePlus2, FolderOpen, RefreshCw, Unlink } from '@lucide/svelte';
  import { isTauri } from '$lib/backend';
  import SettingsSection from '$lib/components/settings/SettingsSection.svelte';
  import { Button } from '$lib/components/ui/button';
  import { getProfileSync } from '$lib/sync/session.svelte';

  const sync = getProfileSync();
  const disabled = $derived(!sync.ready || sync.busy);
  const lastSync = $derived(sync.lastSync ? new Date(sync.lastSync).toLocaleString() : '');
</script>

<SettingsSection
  id="profile-sync" title="Profile sync"
  description="Keep your library, progress, ratings, name and viewing preferences in sync. Friends, device keys and downloads stay here."
>
  <div class="grid min-w-0 gap-4 rounded-3xl bg-(--bg-elevated) p-5 text-sm [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1">
    <div class="flex items-center justify-between gap-3">
      <strong class="flex items-center gap-2">
        {#if sync.link}<CloudCheck class="size-4 text-chart-1" />{/if}
        {sync.link ? 'Automatic sync' : 'Google Drive'}
      </strong>
      <span class="rounded-full bg-(--text)/5 px-2.5 py-1 text-xs text-(--text)/70" role="status">
        {sync.busy ? 'Connecting…' : sync.error ? 'Check sync' : sync.link ? 'On' : 'Off'}
      </span>
    </div>

    {#if sync.link}
      <div class="min-w-0">
        <p class="break-all font-medium">{sync.link.name}</p>
        <p class="mt-1 text-xs leading-5 text-(--text)/60" aria-live="polite">
          {lastSync ? 'Last file sync ' + lastSync : 'Waiting for first sync.'}
        </p>
        <p class="mt-1 text-xs leading-5 text-(--text)/60">Changes sync automatically. Your cloud provider handles uploads.</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button class="gap-2" {disabled} onclick={() => sync.sync()}>
          <RefreshCw class="size-4 {sync.busy ? 'motion-safe:animate-spin' : ''}" /> Sync now
        </Button>
        <Button variant="ghost" class="gap-2" {disabled} onclick={() => sync.disconnect()}>
          <Unlink class="size-4" /> Disconnect
        </Button>
      </div>
      <p class="text-xs leading-5 text-(--text)/55">Disconnecting keeps the file and your local profile.</p>
    {:else}
      <div class="flex flex-wrap gap-2">
        <Button class="gap-2" {disabled} onclick={() => sync.connect(true)}>
          <FilePlus2 class="size-4" /> Create profile file
        </Button>
        <Button variant="ghost" class="gap-2" {disabled} onclick={() => sync.connect(false)}>
          <FolderOpen class="size-4" /> Open existing file
        </Button>
      </div>
      <p class="leading-6 text-(--text)/70">
        Create one file in your Google Drive folder. On your other device, open that same file to merge your profiles.
      </p>
      <p class="text-xs leading-5 text-(--text)/60">
        {#if isTauri()}
          Use Drive for desktop on Windows or select Drive in Android’s file picker. Anyone with access to this file can read your viewing history. Keep it private.
        {:else}
          Browser preview uses a temporary file in memory. Google Drive is available in the installed app.
        {/if}
      </p>
    {/if}
    {#if sync.error}
      <p class="text-xs leading-5 text-chart-5" role="alert">{sync.error}</p>
      {#if !sync.link}
        <Button variant="ghost" {disabled} onclick={() => sync.disconnect()}>Forget saved link</Button>
      {/if}
    {/if}
  </div>
</SettingsSection>
