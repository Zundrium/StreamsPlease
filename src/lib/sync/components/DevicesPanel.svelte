<script lang="ts">
  import { onMount } from 'svelte';
  import { CloudCheck, RefreshCw, Unlink } from '@lucide/svelte';
  import type { Presence } from '$lib/app/presence.svelte';
  import DeviceLink from '$lib/sync/components/DeviceLink.svelte';
  import DeviceRow from '$lib/sync/components/DeviceRow.svelte';
  import FileSync from '$lib/sync/components/FileSync.svelte';
  import { HANDOFF_HEARTBEAT_MS, type DeviceHandoff } from '$lib/sync/handoff.svelte';
  import { syncSummary } from '$lib/sync/device-status.svelte';
  import { getProfileSync } from '$lib/sync/session.svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  let { presence, handoff }: { presence: Presence; handoff: DeviceHandoff } = $props();
  const sync = getProfileSync();
  const devices = $derived(sync.link?.devices);
  const disabled = $derived(!sync.ready || sync.busy);
  const summary = $derived(syncSummary((devices ?? []).map(({ id, name }) => ({
    name, status: sync.devices[id], offline: handoff.presence(id).state === 'offline'
  }))));
  let disconnecting = $state(false);

  function refresh() {
    if (!document.hidden) handoff.refresh();
  }

  onMount(() => {
    refresh();
    const timer = window.setInterval(refresh, HANDOFF_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  });

  async function disconnect() {
    await sync.disconnect();
    disconnecting = false;
  }
</script>

<div class="grid min-w-0 gap-4 text-sm">
  {#if sync.error}
    <p class="leading-relaxed text-chart-5 wrap-anywhere" role="alert">{sync.error}</p>
    {#if sync.unreadable}
      <Button variant="ghost" {disabled} onclick={() => sync.disconnect()}>Forget saved link</Button>
    {/if}
  {/if}

  {#if devices}
    <div class="grid gap-1">
      {#if !sync.error}<p class="text-base font-semibold wrap-anywhere" role="status">{summary}</p>{/if}
      <p class="text-xs leading-5 text-(--text)/70">
        Changes from all devices are combined, so episodes you watch on different devices all count. If you change the same item on two devices, the latest change wins.
      </p>
    </div>
    <div class="flex items-center justify-between gap-2">
      <h3 class="font-semibold">Linked devices</h3>
      <p class="text-xs text-(--text)/65 tabular-nums" role="status">{handoff.onlineCount} of {devices.length} online</p>
    </div>
    <ul class="grid min-w-0 gap-2" aria-label="Linked devices">
      {#each devices as device (device.id)}
        <DeviceRow {device} {handoff} {presence} />
      {/each}
    </ul>
  {:else if sync.link}
    <div class="grid min-w-0 gap-2 rounded-2xl bg-(--text)/5 p-4">
      <h3 class="flex items-center gap-2 font-semibold"><CloudCheck class="size-4 text-chart-1" /> Automatic file sync</h3>
      <p class="wrap-anywhere">{sync.link.name}</p>
      <p class="text-xs leading-5 text-(--text)/65" role="status">
        {sync.lastSync ? 'Last file sync ' + new Date(sync.lastSync).toLocaleString() : 'Waiting for first sync.'}
        Your provider handles uploads.
      </p>
      <p class="leading-relaxed">This device is not visible to others while a profile file is linked. Disconnect the file to link a device directly.</p>
    </div>
  {:else}
    <p class="leading-relaxed text-(--text)/70">
      Link a phone, TV or computer. Your library, progress, ratings, preferences and friends sync while both apps are open.
    </p>
  {/if}

  {#if sync.link && disconnecting}
    <div class="grid gap-2 rounded-2xl bg-(--text)/5 p-3" role="group" aria-label="Confirm disconnection">
      <p>{devices ? 'Disconnect all linked devices?' : 'Stop syncing with this file?'}</p>
      <p class="text-xs text-(--text)/70">{devices ? 'Each device keeps its local profile.' : 'Your file and local profile stay intact.'}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" onclick={() => (disconnecting = false)}>Cancel</Button>
        <Button size="sm" variant="destructive" disabled={!sync.ready} onclick={disconnect}>Confirm disconnect</Button>
      </div>
    </div>
  {:else if sync.link}
    <div class="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" class="gap-1.5" {disabled} onclick={() => { refresh(); void sync.sync(); }}>
        {#if sync.busy}<Spinner class="size-3.5" /> Syncing…{:else}<RefreshCw class="size-3.5" /> Sync now{/if}
      </Button>
      <Button size="sm" variant="ghost" class="gap-1.5 bg-transparent" disabled={!sync.ready} onclick={() => (disconnecting = true)}>
        <Unlink class="size-3.5" /> Disconnect
      </Button>
    </div>
  {/if}

  {#if devices || !sync.link}
    <div class="grid min-w-0 gap-4 {devices ? 'border-t border-(--text)/10 pt-4' : ''}"><DeviceLink /></div>
  {/if}

  {#if !sync.pairingOpen && !sync.link}
    <div class="grid gap-1 border-t border-(--text)/10 pt-2">
      <FileSync />
    </div>
  {/if}
</div>
