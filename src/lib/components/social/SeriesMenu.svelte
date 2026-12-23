<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Users } from '@lucide/svelte';
  import ActionMenu from '$lib/components/social/ActionMenu.svelte';
  import { getTogether } from '$lib/social/context';
  import type { Series } from '$lib/social/watching';

  let { series, children, compact = false, actionPosition = 'right-3 top-12', class: className = '' }: {
    series: Series;
    children: Snippet;
    compact?: boolean;
    actionPosition?: string;
    class?: string;
  } = $props();

  const together = getTogether();
  let names = $derived(together.badge(series));
</script>

<ActionMenu label="Watch together" onSelect={() => together.openPicker(series)} class={'group/social relative min-w-0 ' + className}>
  {@render children()}
  <button
    data-series-action
    type="button"
    aria-label={'Watch ' + series.title + ' together'}
    title={names ? 'Watching with ' + names : 'Watch together'}
    aria-haspopup="dialog"
    class="absolute z-20 flex size-8 items-center justify-center rounded-full bg-black/70 text-white opacity-0 shadow-md backdrop-blur transition hover:bg-black/90 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-white group-hover/social:opacity-100 {compact ? 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2' : actionPosition}"
    onclick={() => together.openPicker(series)}
  >
    <Users class="size-4" />
  </button>
</ActionMenu>
