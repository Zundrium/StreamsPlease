<script lang="ts">
  import { tick } from 'svelte';
  import { ChevronRight, Monitor, RefreshCw, Smartphone, TvMinimalPlay, Wifi } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import CompareDevices from './CompareDevices.svelte';
  import type { NearbySession } from './session.svelte';
  import type { NearbyTarget } from './types';

  let { nearby, joining, stopped, connect, onCancel, onRetry }: {
    nearby: NearbySession;
    joining: boolean;
    stopped: boolean;
    connect: (target: NearbyTarget) => Promise<void>;
    onCancel: () => void;
    onRetry: () => void;
  } = $props();

  const PATIENCE = 10_000;
  const icons = { tv: TvMinimalPlay, phone: Smartphone, pc: Monitor };
  const count = $derived(nearby.devices.length);
  let slow = $state(false);
  let section = $state<HTMLElement | null>(null);

  const summary = $derived.by(() => {
    if (count) return count === 1 ? '1 device found' : count + ' devices found';
    return slow ? 'No devices found yet. Some checks are listed.' : '';
  });

  $effect(() => {
    slow = false;
    if (count) return;
    const timer = setTimeout(() => (slow = true), PATIENCE);
    return () => clearTimeout(timer);
  });

  const options = () => [...section?.querySelectorAll<HTMLElement>('li button') ?? []];

  function restoreFocus(index: number) {
    if (section?.contains(document.activeElement)) return;
    const buttons = options();
    (buttons[Math.min(index, buttons.length - 1)] ?? section)?.focus({ preventScroll: true });
  }

  $effect.pre(() => {
    void [nearby.devices, nearby.prompt, nearby.waiting];
    const { activeElement } = document;
    if (!section?.contains(activeElement)) return;
    const index = Math.max(0, options().findIndex(option => option === activeElement));
    void tick().then(() => restoreFocus(index));
  });
</script>

<section bind:this={section} tabindex="-1" class="grid min-w-0 gap-3 outline-none" aria-label="Devices nearby">
  {#if nearby.prompt}
    <CompareDevices {nearby} {onCancel} />
  {:else}
    <div class="grid gap-1">
      <h3 class="flex items-center gap-2 font-semibold"><Wifi class="size-4" /> Devices nearby</h3>
      {#if nearby.name}<p class="text-(--text)/70">Visible as <strong class="font-medium text-(--text)">{nearby.name}</strong></p>{/if}
      <p class="leading-relaxed text-(--text)/70">Open My devices on your other device. Both need the same network.</p>
    </div>
    {#if nearby.message}<p role="alert" class="leading-relaxed text-chart-5">{nearby.message}</p>{/if}
    <p class="sr-only" role="status">{summary}</p>
    {#if count}
      <ul class="grid gap-1.5" aria-label="Devices nearby">
        {#each nearby.devices as device (device.id)}
          {@const Icon = icons[device.platform]}
          <li class="min-w-0">
            <Button variant="option" class="gap-3 rounded-2xl bg-(--text)/5 p-3 hover:bg-(--text)/10" aria-disabled={joining}
              aria-label={'Connect to ' + device.name} onclick={() => { if (!joining) void nearby.choose(device.id, connect); }}>
              <span class="grid size-10 shrink-0 place-items-center rounded-full bg-(--bg-elevated)"><Icon class="size-5" /></span>
              <span class="min-w-0 flex-1 truncate font-medium">{device.name}</span>
              {#if nearby.pending === device.id}<Spinner class="size-4" />
              {:else}<ChevronRight class="size-4 text-(--text)/60" />{/if}
            </Button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if joining}
      <p class="flex items-center gap-2 text-(--text)/80" role="status"><Spinner class="size-4" /> Connecting…</p>
    {:else if nearby.unavailable || stopped}
      <div class="grid justify-items-start gap-2">
        {#if nearby.unavailable}
          <p role="status" class="leading-relaxed">Nearby discovery is unavailable. Check your network or use the QR code below.</p>
        {/if}
        <Button variant="ghost" size="sm" class="gap-1.5" onclick={onRetry}><RefreshCw class="size-3.5" /> Try again</Button>
      </div>
    {:else if !count}
      <p class="flex items-center gap-2 text-(--text)/80"><Spinner class="size-4" /> Searching your network…</p>
      {#if slow}
        <div class="grid gap-1.5 rounded-2xl bg-(--text)/5 p-3 leading-relaxed">
          <p class="font-medium">Nothing found yet. Check both devices:</p>
          <ul class="list-disc pl-5 text-(--text)/75">
            <li>They use the same Wi-Fi or network, not a guest network.</li>
            <li>VPN is off.</li>
            <li>StreamsPlease is version 1.1.1 or later.</li>
          </ul>
        </div>
      {/if}
    {/if}
  {/if}
</section>
