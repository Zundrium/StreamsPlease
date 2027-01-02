<script lang="ts">
  import { DoorOpen, MonitorSmartphone, Pause, Play, Unlink } from '@lucide/svelte';
  import type { Presence } from '$lib/app/presence.svelte';
  import { canJoinRoom, continueLabel, type DeviceHandoff } from '$lib/sync/handoff.svelte';
  import { getProfileSync } from '$lib/sync/session.svelte';
  import type { LinkedDevice } from '$lib/sync/types';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  let { device, handoff, presence }: { device: LinkedDevice; handoff: DeviceHandoff; presence: Presence } = $props();
  const sync = getProfileSync();
  const status = $derived(sync.devices[device.id]);
  const signal = $derived(handoff.presence(device.id));
  const playback = $derived(signal.playback);
  const online = $derived(signal.state === 'online');
  const join = $derived(playback && canJoinRoom(playback));
  const offer = $derived(handoff.offers.find(offer => offer.device.id === device.id));
  let removing = $state(false);

  function syncTime(at: number) {
    const date = new Date(at);
    if (date.toDateString() !== new Date().toDateString()) return date.toLocaleString();
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
</script>

<li class="grid min-w-0 gap-3 rounded-2xl bg-(--text)/5 p-3">
  <div class="flex items-center gap-3">
    <span class="relative grid size-10 shrink-0 place-items-center rounded-full bg-(--bg-elevated) text-(--text)/75">
      <MonitorSmartphone class="size-5" />
      {#if signal.state !== 'checking'}
        <span class="absolute right-0 bottom-0 size-3 rounded-full border-2 border-(--bg-elevated) {online ? 'bg-chart-2' : 'bg-(--text)/35'}"></span>
      {/if}
    </span>
    <div class="min-w-0 flex-1">
      <p class="font-semibold wrap-anywhere">{device.name}</p>
      {#if signal.profile}
        <p class="text-xs leading-5 text-(--text)/75 wrap-anywhere">Profile: {signal.profile.name || 'Main profile'}</p>
      {/if}
      <p class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5 text-(--text)/65">
        <span class={online ? 'font-medium text-(--text)' : ''}>
          {online ? 'Online' : signal.state === 'checking' ? 'Checking…' : 'Offline'}
        </span>
        {#if status?.at}
          <span class="tabular-nums">· Synced {syncTime(status.at)}</span>
        {:else if !status?.error}
          <span>· Waiting for first sync</span>
        {/if}
      </p>
    </div>
    {#if !removing}
      <Button variant="ghost" size="icon" class="size-9 bg-transparent" disabled={!sync.ready}
        aria-label={'Remove ' + device.name} title="Remove device" onclick={() => (removing = true)}>
        <Unlink class="size-4" />
      </Button>
    {/if}
  </div>
  {#if removing}
    <p class="text-xs leading-5 text-(--text)/75 wrap-anywhere">
      Remove {device.name} from all your linked devices? It keeps its local profile.
    </p>
    <div class="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="ghost" onclick={() => (removing = false)}>Cancel</Button>
      <Button size="sm" variant="destructive" disabled={!sync.ready} onclick={() => sync.removeDevice(device.id)}>Remove device</Button>
    </div>
  {:else}
    {#if status?.error}
      <p class="text-xs leading-5 text-(--text)/70 wrap-anywhere">{status.error}</p>
    {/if}
    {#if playback}
      <div class="flex flex-wrap items-center gap-2 border-t border-(--text)/10 pt-3">
        <div class="min-w-0 flex-1 basis-36">
          <p class="flex items-center gap-1.5 text-xs text-(--text)/70">
            {#if playback.playing}<Play class="size-3" fill="currentColor" /> Playing
            {:else}<Pause class="size-3" fill="currentColor" /> Paused{/if}
            {#if playback.roomName}<span class="truncate">· {playback.roomName}</span>
            {:else if join} · In a room{/if}
          </p>
          <p class="mt-1 text-sm font-medium wrap-anywhere">
            {playback.media.title}{playback.media.episode ? ' · E' + playback.media.episode : ''}
          </p>
        </div>
        {#if offer && presence.canJoin}
          <Button size="sm" class="max-w-full gap-1.5" disabled={Boolean(handoff.asking)} onclick={() => void presence.continueFrom(device.id)}>
            {#if handoff.asking?.id === device.id}<Spinner class="size-3.5" />
            {:else if join}<DoorOpen class="size-3.5" />{/if}
            <span class="min-w-0 truncate">{continueLabel(offer)}</span>
          </Button>
        {/if}
      </div>
    {/if}
  {/if}
</li>
