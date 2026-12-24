<script lang="ts">
  import { Star } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { detailAction } from '$lib/components/catalog/detail-action';
  import { ratingSeries, type RatingSeries } from '$lib/ratings/model';
  import { getRatings } from '$lib/ratings/store.svelte';
  import type { LibraryEntry } from '$lib/types';

  let { series, entry, detail = false }: {
    series: RatingSeries;
    entry?: LibraryEntry;
    detail?: boolean;
  } = $props();

  const ratings = getRatings();
  const target = $derived.by(() => {
    if (!entry || (series.anilistId && entry.anilistId && series.anilistId !== entry.anilistId)) return series;
    const saved = ratingSeries(entry);
    return {
      ...saved, anilistId: series.anilistId ?? saved.anilistId, malId: series.malId ?? saved.malId,
      episodes: series.episodes ?? saved.episodes
    };
  });
  const score = $derived(ratings.index.find(target)?.score);
  const label = $derived(score ? `Edit your rating for ${series.title}, ${score} out of 10` : `Rate ${series.title}`);
</script>

<Button
  variant="ghost"
  size="sm"
  class="relative z-10 tabular-nums focus-visible:outline-2 focus-visible:outline-chart-1 {detail
    ? detailAction
    : 'h-[clamp(1.625rem,14cqw,2.25rem)] min-h-7 w-full gap-[3cqw] rounded-full bg-(--text)/8 px-[5cqw] text-[clamp(0.6875rem,5.8cqw,0.875rem)] hover:bg-(--text)/14 max-sm:h-10 pointer-coarse:h-10'}"
  aria-label={label}
  title={score ? `Your rating · ${score}/10` : 'Give this series a rating'}
  disabled={!ratings.ready}
  onclick={() => ratings.open(target, !score && target.listStatus === 'Completed')}
>
  {#if detail}
    <Star class={score ? 'fill-amber-300 text-amber-300' : ''} />
    {score ? `Your rating ${score}/10` : 'Rate'}
  {:else}
    <Star class="size-[1.1em] {score ? 'fill-amber-300 text-amber-300' : 'text-(--text)/60'}" />
    <span class="mr-auto text-(--text)/75 @max-[8rem]:sr-only">Your rating</span>
    <span><strong class={score ? 'text-(--text)' : ''}>{score ?? '?'}</strong><span class="text-(--text)/55">/10</span></span>
  {/if}
</Button>
