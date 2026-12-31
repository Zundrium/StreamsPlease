<script lang="ts">
  import { Button } from '$lib/ui/button';
  import type { Snippet } from 'svelte';
  import { Users } from '@lucide/svelte';
  import ActionMenu from '$lib/social/components/ActionMenu.svelte';
  import { isTelevision } from '$lib/backend/invoke';
  import { getTogether } from '$lib/social/context';
  import type { Series } from '$lib/social/watching';

  let { series, children, compact = false, ready = true, actionPosition = 'right-3 top-12', class: className = '' }: {
    series: Series;
    children: Snippet;
    compact?: boolean;
    ready?: boolean;
    actionPosition?: string;
    class?: string;
  } = $props();

  const together = getTogether();
  const layout = $derived('group/social relative min-w-0 ' + className);
</script>

{#snippet content()}
  {@render children()}
  {#if ready}
    <Button variant="surface"
      data-series-action
      type="button"
      aria-label={'Watch ' + series.title + ' together'}
      title="Watch together"
      aria-haspopup="dialog"
      class="absolute z-20 flex size-8 items-center justify-center rounded-full bg-black/70 text-white opacity-0 shadow-md backdrop-blur transition hover:bg-black/90 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-white group-hover/social:opacity-100 {compact ? 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2' : actionPosition}"
      onclick={() => together.openPicker(series)}
    >
      <Users class="size-4" />
    </Button>
  {/if}
{/snippet}

{#if isTelevision()}
  <div class={layout}>{@render content()}</div>
{:else}
  <ActionMenu label="Watch together" onSelect={() => together.openPicker(series)} onSync={() => together.openPicker(series, 'sync')} class={layout}>
    {@render content()}
  </ActionMenu>
{/if}
