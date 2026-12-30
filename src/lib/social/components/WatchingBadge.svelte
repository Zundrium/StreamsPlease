<script lang="ts">
  import { Button } from '$lib/ui/button';
  import { Link } from '@lucide/svelte';
  import { cn } from '$lib/ui/classes';
  import { getTogether } from '$lib/social/context';
  import type { Series } from '$lib/social/watching';

  let { series, class: className }: { series: Series; class?: string } = $props();
  const together = getTogether();
  let names = $derived(together.series.badge(series));
</script>

{#if names}
  <Button variant="surface"
    class={cn(
      'relative z-10 inline-flex max-w-full items-center gap-1.5 rounded-full bg-chart-1/12 px-2 py-1 align-middle text-[11px] font-medium leading-4 text-chart-1 transition hover:bg-chart-1/20 focus-visible:outline-2 focus-visible:outline-chart-1',
      className
    )}
    aria-haspopup="dialog"
    title={'Synced with ' + names}
    onclick={() => together.openPicker(series, 'sync')}
  >
    <Link class="size-3.5 shrink-0" />
    <span class="line-clamp-2 text-left wrap-anywhere">Synced with {names}</span>
  </Button>
{/if}
