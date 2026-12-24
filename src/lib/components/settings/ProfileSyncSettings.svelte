<script lang="ts">
  import { CloudCheck, FilePlus2, FolderOpen, MonitorSmartphone, RefreshCw, Unlink, X } from '@lucide/svelte';
  import { isTauri } from '$lib/backend';
  import DeviceLink from '$lib/components/settings/DeviceLink.svelte';
  import SettingsSection from '$lib/components/settings/SettingsSection.svelte';
  import { Button } from '$lib/components/ui/button';
  import { getProfileSync } from '$lib/sync/session.svelte';

  const sync = getProfileSync();
  const disabled = $derived(!sync.ready || sync.busy);
  const lastSync = $derived(sync.lastSync ? new Date(sync.lastSync).toLocaleString() : '');
</script>

<SettingsSection
  id="profile-sync" title="Profile sync"
  description="Keep your library, progress, ratings, name and viewing preferences in sync. Friends and downloads stay here."
>
  <div class="grid min-w-0 gap-4 rounded-3xl bg-(--bg-elevated) p-5 text-sm [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1">
    <div class="flex items-center justify-between gap-3">
      <strong class="flex items-center gap-2">
        {#if sync.link}<CloudCheck class="size-4 text-chart-1" />{/if}
        {sync.link?.devices ? 'Linked devices' : sync.link ? 'Automatic file sync' : 'Link your devices'}
      </strong>
      <span class="rounded-full bg-(--text)/5 px-2.5 py-1 text-xs text-(--text)/70" role="status">
        {sync.busy ? 'Syncing…' : sync.error ? 'Check sync' : sync.link ? 'On' : 'Off'}
      </span>
    </div>

    {#if sync.error}
      <p class="text-xs leading-5 text-chart-5" role="alert">{sync.error}</p>
      {#if sync.unreadable}
        <Button variant="ghost" {disabled} onclick={() => sync.disconnect()}>Forget saved link</Button>
      {/if}
    {/if}

    {#if sync.link}
      {#if sync.link.devices}
        <ul class="grid gap-1" aria-label="Linked devices">
          {#each sync.link.devices as device (device.id)}
            {@const status = sync.devices[device.id]}
            <li class="flex min-w-0 items-center gap-3 rounded-2xl bg-(--text)/5 p-3">
              <MonitorSmartphone class="size-5 shrink-0 text-(--text)/60" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{device.name}</span>
                <span class="block text-xs leading-5 text-(--text)/60">
                  {status?.error ?? (status?.at ? 'Synced ' + new Date(status.at).toLocaleTimeString() : 'Waiting for first sync.')}
                </span>
              </span>
              <Button size="icon" variant="ghost" class="size-8" disabled={!sync.ready} aria-label={'Remove ' + device.name} onclick={() => sync.removeDevice(device.id)}>
                <X class="size-4" />
              </Button>
            </li>
          {/each}
        </ul>
        <p class="text-xs leading-5 text-(--text)/60">Changes sync directly while StreamsPlease is open on both devices.</p>
        <DeviceLink />
      {:else}
        <div class="min-w-0">
          <p class="break-all font-medium">{sync.link.name}</p>
          <p class="mt-1 text-xs leading-5 text-(--text)/60" aria-live="polite">
            {lastSync ? 'Last file sync ' + lastSync : 'Waiting for first sync.'}
          </p>
          <p class="mt-1 text-xs leading-5 text-(--text)/60">Changes sync automatically. Your cloud provider handles uploads.</p>
        </div>
      {/if}
      <div class="flex flex-wrap gap-2">
        <Button class="gap-2" {disabled} onclick={() => sync.sync()}>
          <RefreshCw class="size-4 {sync.busy ? 'motion-safe:animate-spin' : ''}" /> Sync now
        </Button>
        <Button variant="ghost" class="gap-2" disabled={sync.link.devices ? !sync.ready : disabled} onclick={() => sync.disconnect()}>
          <Unlink class="size-4" /> Disconnect
        </Button>
      </div>
      <p class="text-xs leading-5 text-(--text)/55">Disconnecting keeps {sync.link.devices ? 'your local profile on every device' : 'the file and your local profile'}.</p>
    {:else}
      <p class="leading-6 text-(--text)/70">
        Show a QR code on one device and scan it with the other. Your profiles merge and sync directly, without an account.
      </p>
      <DeviceLink />
      <div class="grid gap-2 border-t border-(--text)/10 pt-4">
        <p class="font-medium">Or sync through a file</p>
        <p class="text-xs leading-5 text-(--text)/60">
          {#if isTauri()}
            Create one file in your Google Drive folder and open it on your other device. Your devices don’t need to be on at the same time. Keep the file private, because it contains your viewing history.
          {:else}
            Browser preview uses a temporary file in memory and links a sample device. Real sync is available in the installed app.
          {/if}
        </p>
        <div class="flex flex-wrap gap-2">
          <Button variant="ghost" class="gap-2" {disabled} onclick={() => sync.connect(true)}>
            <FilePlus2 class="size-4" /> Create profile file
          </Button>
          <Button variant="ghost" class="gap-2" {disabled} onclick={() => sync.connect(false)}>
            <FolderOpen class="size-4" /> Open existing file
          </Button>
        </div>
      </div>
    {/if}
  </div>
</SettingsSection>
