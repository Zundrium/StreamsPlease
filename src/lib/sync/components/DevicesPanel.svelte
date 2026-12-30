<script lang="ts">
  import { onMount } from 'svelte';
  import { CloudCheck, RefreshCw, TvMinimalPlay, Unlink } from '@lucide/svelte';
  import type { Presence } from '$lib/app/presence.svelte';
  import WatchOnTv from '$lib/room/components/WatchOnTv.svelte';
  import { getTogether } from '$lib/social/context';
  import DeviceLink from '$lib/sync/components/DeviceLink.svelte';
  import DeviceRow from '$lib/sync/components/DeviceRow.svelte';
  import FileSync from '$lib/sync/components/FileSync.svelte';
  import { HANDOFF_HEARTBEAT_MS, type DeviceHandoff } from '$lib/sync/handoff.svelte';
  import { getProfileSync } from '$lib/sync/session.svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  let { presence, handoff, onRemote }: { presence: Presence; handoff: DeviceHandoff; onRemote: () => void } = $props();
  const sync = getProfileSync();
  const { room } = getTogether();
  const devices = $derived(sync.link?.devices);
  const remote = $derived(room.remote && (room.role !== 'host' || room.ownDevice));
  const disabled = $derived(!sync.ready || sync.busy);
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

  {#if !sync.pairingOpen}
    {#if devices}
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
          Your provider handles uploads. Disconnect the file to link a device directly.
        </p>
      </div>
    {:else}
      <div class="grid gap-1.5">
        <h3 class="font-semibold">Link a phone or computer</h3>
        <p class="leading-relaxed text-(--text)/70">
          Choose <strong>Add a device</strong> here and <strong>Find nearby</strong> on the other device.
          Your library, progress, ratings, preferences and friends sync while both apps are open.
        </p>
      </div>
    {/if}
  {/if}

  <div class={devices && !sync.pairingOpen && !disconnecting ? 'flex flex-wrap items-center gap-2' : 'grid min-w-0 gap-3'}>
    {#if !sync.link || (devices && !disconnecting)}
      <DeviceLink />
    {/if}
    {#if !sync.pairingOpen && sync.link}
      {#if disconnecting}
        <div class="grid gap-2 rounded-2xl bg-(--text)/5 p-3" role="group" aria-label="Confirm disconnection">
          <p>{devices ? 'Disconnect all linked devices?' : 'Stop syncing with this file?'}</p>
          <p class="text-xs text-(--text)/70">{devices ? 'Each device keeps its local profile.' : 'Your file and local profile stay intact.'}</p>
          <div class="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onclick={() => (disconnecting = false)}>Cancel</Button>
            <Button size="sm" variant="destructive" disabled={!sync.ready} onclick={disconnect}>Confirm disconnect</Button>
          </div>
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" class="gap-1.5" {disabled} onclick={() => { refresh(); void sync.sync(); }}>
            {#if sync.busy}<Spinner class="size-3.5" /> Syncing…{:else}<RefreshCw class="size-3.5" /> Sync now{/if}
          </Button>
          <Button size="sm" variant="ghost" class="gap-1.5 bg-transparent" disabled={!sync.ready} onclick={() => (disconnecting = true)}>
            <Unlink class="size-3.5" /> Disconnect
          </Button>
        </div>
      {/if}
    {/if}
  </div>

  {#if !sync.pairingOpen}
    <div class="grid gap-1 border-t border-(--text)/10 pt-2">
      {#if remote}
        <Button variant="option" class="gap-3 rounded-2xl px-3 py-3" onclick={onRemote}>
          <TvMinimalPlay class="size-5 text-chart-1" />
          <span class="grid min-w-0 gap-0.5">
            <span class="font-medium">Open TV remote</span>
            <span class="text-xs text-(--text)/65 wrap-anywhere">{room.hostName} · Room access only</span>
          </span>
        </Button>
      {:else}
        <WatchOnTv row />
      {/if}
      {#if !sync.link}<FileSync />{/if}
    </div>
  {/if}
</div>
