<script lang="ts">
  import { ChevronDown, ChevronUp, Users } from '@lucide/svelte';
  import RoomPerson from '$lib/components/room/RoomPerson.svelte';
  import { getTogether } from '$lib/social/context';

  let { hasVideo, visible }: { hasVideo: boolean; visible: boolean } = $props();
  const together = getTogether();
  const { room } = together;
  let expanded = $state(true);
</script>

<aside
  inert={!visible}
  class="player-chrome absolute right-5 z-30 max-h-[50%] cursor-auto overflow-y-auto rounded-2xl bg-black/55 p-1.5 text-white shadow-lg backdrop-blur-md transition-opacity duration-300 {visible ? 'opacity-100' : 'pointer-events-none opacity-0'} {hasVideo ? 'top-16' : 'top-5'} {expanded ? 'w-52' : ''}"
  aria-label="Room status"
>
  <div class="flex items-center justify-between gap-1">
    <button class="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1 text-white/80 hover:bg-white/10 focus-visible:outline-white"
      aria-label="Open room controls" onclick={() => (together.panel = 'room')}>
      <Users class="size-3.5" />
      <span class="text-xs font-medium">{room.link === 'reconnecting' ? 'Reconnecting…' : room.roster.length + ' in room'}</span>
    </button>
    <button class="grid size-6 place-items-center rounded-lg text-white/70 hover:bg-white/10 focus-visible:outline-white"
      aria-label={expanded ? 'Collapse room status' : 'Expand room status'} aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
      {#if expanded}<ChevronUp class="size-3.5" />{:else}<ChevronDown class="size-3.5" />{/if}
    </button>
  </div>
  {#if expanded}
    <ul class="mt-1 border-t border-white/10 pt-1">
      {#each room.roster as person (person.id)}
        <li><RoomPerson {person} selfId={room.selfId} compact /></li>
      {/each}
    </ul>
    {#if together.canShareEpisode}
      <button class="mt-1 w-full rounded-lg bg-white/10 py-1.5 text-xs hover:bg-white/20 focus-visible:outline-white" onclick={() => together.shareEpisode()}>Share episode</button>
    {/if}
  {/if}
</aside>
