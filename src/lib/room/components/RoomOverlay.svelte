<script lang="ts">
  import { DoorOpen, UserRoundPlus } from '@lucide/svelte';
  import RoomActions from '$lib/room/components/RoomActions.svelte';
  import RoomRoster from '$lib/room/components/RoomRoster.svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import { getTogether } from '$lib/social/context';

  let { starting, preparing, class: className = '' }: {
    starting: boolean;
    preparing: boolean;
    class?: string;
  } = $props();
  const together = getTogether();
  const { room, social } = together;
  const alone = $derived(room.roster.length <= 1);
  const title = $derived(room.hostName || room.roleLabel);
  const status = $derived.by(() => {
    if (room.role === 'solo') return 'You are watching on your own.';
    if (room.role === 'connecting') return 'Connecting…';
    if (room.link === 'reconnecting') return 'Reconnecting to the host…';
    return [room.roleLabel, room.peopleLabel, room.locked && 'Locked'].filter(Boolean).join(' · ');
  });
</script>

<section class="flex min-h-0 w-full flex-col gap-3 {className}" aria-label="Room">
  <div class="shrink-0">
    <h2 class="text-base font-semibold tracking-[-0.02em] wrap-anywhere">{title}</h2>
    <p class="text-xs text-(--text)/65" role="status" aria-live="polite">{status}</p>
  </div>
  {#if !alone && !preparing}
    <RoomRoster participants={room.roster} routes={room.routes} selfId={room.selfId} compact
      class="no-scrollbar min-h-0 overflow-y-auto" onRemove={room.role === 'host' ? room.remove : undefined} />
  {/if}
  {#if together.waiting && !starting}
    <p role="status" class="flex items-center gap-2 text-xs"><Spinner class="size-3.5" />Waiting for friends · {together.waiting}</p>
  {/if}
  <div class="flex shrink-0 flex-wrap gap-2">
    {#if together.canShareEpisode}
      <Button size="sm" class="w-full" onclick={() => together.shareEpisode()}>Share episode</Button>
    {/if}
    {#if room.role === 'solo' && !starting}
      <Button size="sm" class="w-full gap-1.5" disabled={!social.id || social.connecting} onclick={() => void together.openRoom()}><DoorOpen class="size-3.5" />Create room</Button>
    {:else if room.role === 'host' && !starting}
      <Button size="sm" class="w-full gap-1.5" disabled={room.locked} onclick={() => (together.panel = 'room')}><UserRoundPlus class="size-3.5" />Invite friends</Button>
    {/if}
    <RoomActions />
  </div>
</section>
