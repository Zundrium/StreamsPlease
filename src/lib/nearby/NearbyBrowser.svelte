<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronRight, Monitor, RefreshCw, ScanLine, Smartphone, TvMinimalPlay, Wifi } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import { callBackend } from '$lib/backend/invoke';
  import { createRoomChannel } from '$lib/room/transport';
  import CompareDevices from './CompareDevices.svelte';
  import { NearbySession } from './session.svelte';
  import type { NearbyKind, NearbyTarget } from './types';

  let { kind, connect, scan, onCancel, disabled = false }: {
    kind: NearbyKind;
    connect: (target: NearbyTarget) => Promise<void>;
    scan?: () => Promise<void>;
    onCancel?: () => void;
    disabled?: boolean;
  } = $props();

  const nearby = new NearbySession(callBackend, createRoomChannel);
  const television = $derived(kind === 'tv');
  const busy = $derived(disabled || Boolean(nearby.pending));
  let searching = $state(true);

  function search() {
    searching = true;
    void nearby.browse(kind);
  }

  $effect(() => {
    if (!searching) return;
    const timer = setTimeout(() => (searching = false), 6000);
    return () => clearTimeout(timer);
  });

  onMount(() => {
    search();
    return () => nearby.stop();
  });
</script>

{#if nearby.prompt}
  <CompareDevices {nearby} {kind} />
{:else}
  <section class="grid min-w-0 gap-4 text-sm" aria-label="Nearby devices">
    <div class="flex items-center justify-between gap-2">
      <h3 class="flex items-center gap-2 font-semibold"><Wifi class="size-4" /> {television ? 'Nearby TVs' : 'Nearby devices'}</h3>
      <Button variant="ghost" size="sm" class="gap-1.5" disabled={busy} onclick={search}>
        <RefreshCw class="size-3.5" /> Refresh
      </Button>
    </div>
    {#if nearby.error}
      <p role="alert" class="leading-relaxed text-chart-5">{nearby.error}</p>
    {/if}
    {#if nearby.devices.length}
      <ul class="grid gap-1.5">
        {#each nearby.devices as device (device.id)}
          {@const Icon = television ? TvMinimalPlay : device.id.startsWith('phone-') ? Smartphone : Monitor}
          <li class="min-w-0">
            <Button variant="option" class="gap-3 rounded-2xl bg-(--text)/5 p-3 hover:bg-(--text)/10" disabled={busy}
              aria-label={'Connect to ' + device.name} onclick={() => void nearby.choose(device.id, connect)}>
              <span class="grid size-10 shrink-0 place-items-center rounded-full bg-(--bg-elevated)"><Icon class="size-5" /></span>
              <span class="min-w-0 flex-1 truncate font-medium">{device.name}</span>
              {#if nearby.pending === device.id}<Spinner class="size-4" />
              {:else}<ChevronRight class="size-4 text-(--text)/60" />{/if}
            </Button>
          </li>
        {/each}
      </ul>
    {:else if !nearby.error}
      <p class="flex items-center gap-2 text-(--text)/80" role="status">
        {#if searching}<Spinner class="size-4" /> Searching your network…
        {:else}{television ? 'No TVs found yet.' : 'No devices found yet.'}{/if}
      </p>
    {/if}
    <p class="text-sm leading-relaxed text-(--text)/70">
      {#if television}
        On your TV, open StreamsPlease and choose <strong>Watch on this TV</strong> in <strong>Player</strong>.
        Connect both devices to the same network, then choose the name shown on the TV.
      {:else}
        On your other device, open <strong>My devices</strong> and choose <strong>Add a device</strong>. Connect both devices to the same network.
      {/if}
    </p>
    {#if scan}
      <Button variant="ghost" class="w-full gap-2" disabled={busy} onclick={() => void scan?.()}>
        <ScanLine class="size-4" /> Scan QR code
      </Button>
    {/if}
  </section>
{/if}
{#if onCancel && (!nearby.prompt || nearby.waiting)}
  <Button variant="ghost" class="justify-self-start" data-mobile-back onclick={onCancel}>Cancel</Button>
{/if}
