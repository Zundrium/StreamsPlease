<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { AlertCircle, MonitorSmartphone, X } from '@lucide/svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/ui/alert';
  import { Button } from '$lib/ui/button';
  import { Card, CardContent } from '$lib/ui/card';
  import { Spinner } from '$lib/ui/spinner';
  import FriendsPanel from '$lib/social/components/FriendsPanel.svelte';
  import InvitePicker from '$lib/social/components/InvitePicker.svelte';
  import SyncPicker from '$lib/social/components/SyncPicker.svelte';
  import SocialNotices from '$lib/social/components/SocialNotices.svelte';
  import { getTogether } from '$lib/social/context';
  import { callBackend, isDesktop } from '$lib/backend/invoke';
  import NearbyBrowser from '$lib/nearby/NearbyBrowser.svelte';
  import RoomActions from '$lib/room/components/RoomActions.svelte';
  import RoomQueue from '$lib/room/components/RoomQueue.svelte';
  import RoomRoster from '$lib/room/components/RoomRoster.svelte';
  import RoomStart from '$lib/room/components/RoomStart.svelte';
  import type { RoomCloseReason } from '$lib/room/protocol';

  let { onAddSeries, devices }: { onAddSeries: () => void; devices: Snippet } = $props();
  const together = getTogether();
  const { room, close: onClose } = together;

  const CLOSE_MESSAGES: Record<RoomCloseReason, string> = {
    ended: 'The host ended the room.',
    removed: 'The host removed you from the room.',
    full: 'The room is full.',
    locked: 'The host locked the room.',
    hostLost: 'The connection to the host was lost. Ask the host for a new invite code.',
    failed: 'The room stopped because of a connection problem. Host or join again.'
  };

  let dialog = $state<HTMLDivElement | null>(null);
  const managing = $derived(together.panel === 'devices');
  const inline = $derived(managing || together.panel === 'tv');
  const notice = $derived(room.error || (room.closeReason ? CLOSE_MESSAGES[room.closeReason] : ''));
  const title = $derived.by(() => {
    switch (together.panel) {
      case 'devices': return 'My devices';
      case 'friends': return 'Friends';
      case 'queue': return 'Up next';
      case 'tv': return 'Watch on TV';
      case 'sync': return 'Sync series';
      case 'invite': return 'Watch together';
      default: return room.hostName || 'Room';
    }
  });

  $effect(() => {
    const previous = document.activeElement;
    dialog?.querySelector<HTMLElement>('input, button')?.focus();
    return () => {
      if (previous instanceof HTMLElement) void tick().then(() => previous.focus({ preventScroll: true }));
    };
  });

  function addSeries(): void {
    onClose();
    onAddSeries();
  }
</script>

<div
  bind:this={dialog}
  class="fixed inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/70 p-2 sm:p-5 backdrop-blur-sm [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}
>
  <Card class="max-h-full w-full min-w-0 max-w-lg gap-0 overflow-y-auto p-0 bg-(--bg-elevated) text-(--text) shadow-2xl {managing ? 'scroll-pt-20' : ''}" role="dialog" aria-modal="true" aria-labelledby="room-title">
    <div class="flex shrink-0 items-center justify-between gap-3 px-5 pt-5 {managing ? 'sticky top-0 z-10 bg-(--bg-elevated) pb-3' : ''}">
      <h2 id="room-title" class="flex min-w-0 items-center gap-2.5 text-xl font-semibold tracking-[-0.03em] wrap-anywhere">
        {#if managing}<MonitorSmartphone class="size-5 shrink-0 text-chart-1" />{/if}
        {title}
      </h2>
      <Button variant="ghost" size="icon" class="size-9" aria-label="Close" onclick={onClose}><X class="size-4" /></Button>
    </div>
    <CardContent class="shrink-0 gap-5 p-5 {managing ? 'pt-2' : ''}">
      {#if notice && !managing}
        <Alert variant="destructive"><AlertCircle class="size-5" /><AlertTitle>{room.closeReason ? 'The room closed' : 'That did not work'}</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>
      {/if}

      {#if managing}
        {@render devices()}
      {:else if together.panel === 'tv'}
        <NearbyBrowser kind="tv" disabled={together.connectingTv}
          connect={(target) => together.watchOnTv(callBackend, target)}
          scan={isDesktop() ? undefined : () => together.watchOnTv(callBackend)}
        />
      {:else if together.panel === 'invite' && together.target}
        <InvitePicker series={together.target} />
      {:else if together.panel === 'sync' && together.target}
        <SyncPicker series={together.target} />
      {:else if together.panel === 'friends'}
        {#if together.target}
          <Button variant="ghost" class="max-w-full" onclick={() => (together.panel = together.picker)}>
            <span class="truncate">Back to {together.target.title}</span>
          </Button>
        {/if}
        <FriendsPanel />
      {:else if together.panel === 'queue'}
        <RoomQueue showCurrent onAdd={addSeries} />
      {:else}
        <p class="text-sm text-(--text)/70">
          {room.roleLabel}{#if room.peopleLabel} · {room.peopleLabel}{/if}
        </p>
        {#if room.link === 'reconnecting'}
          <p class="flex items-center gap-3 text-sm text-(--text)/70" role="status" aria-live="polite"><Spinner class="size-4" />Reconnecting to the host</p>
        {/if}
        {#if room.active}
          <RoomRoster participants={room.roster} routes={room.routes} selfId={room.selfId} onRemove={room.role === 'host' ? room.remove : undefined} />
        {/if}
        {#if together.canShareEpisode}
          <Button onclick={() => together.shareEpisode()}>Share episode</Button>
        {/if}
        <RoomStart headings={false} onAdd={addSeries} />
        <RoomQueue showCurrent onAdd={addSeries} />
        <div class="flex flex-wrap gap-2"><RoomActions /></div>
      {/if}
      {#if inline}<SocialNotices inline />{/if}
    </CardContent>
    {#if !inline}<SocialNotices />{/if}
  </Card>
</div>
