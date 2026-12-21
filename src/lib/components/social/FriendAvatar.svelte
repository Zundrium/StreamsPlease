<script lang="ts">
  import type { Friend } from '$lib/types';
  import { friendId } from '$lib/social/codes';

  let { friend, online }: { friend: Friend; online?: boolean } = $props();
  const colors = [
    'bg-chart-1/15 text-chart-1', 'bg-chart-2/15 text-chart-2',
    'bg-chart-4/15 text-chart-4', 'bg-chart-5/15 text-chart-5'
  ];
  let hue = $derived(friendId(friend.code).charCodeAt(0) % colors.length);
</script>

<span class="relative grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold {colors[hue]}" aria-hidden="true">
  {Array.from(friend.name)[0]?.toLocaleUpperCase()}
  {#if online !== undefined}
    <span class="absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-(--bg-elevated) {online ? 'bg-chart-2' : 'bg-neutral-500'}"></span>
  {/if}
</span>
