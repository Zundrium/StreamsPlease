<script lang="ts">
  import { UserRound } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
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
  size={detail ? 'lg' : 'sm'}
  class="relative z-10 tabular-nums focus-visible:outline-2 focus-visible:outline-chart-1 {detail
    ? 'gap-2 bg-(--bg-elevated)/72 backdrop-blur max-sm:px-3 max-sm:text-sm'
    : 'h-7 gap-1 px-2 text-[clamp(0.75rem,5.3cqw,1rem)] pointer-coarse:h-9'}"
  aria-label={label}
  title={score ? `Your rating · ${score}/10` : 'Give this series a rating'}
  disabled={!ratings.ready}
  onclick={() => ratings.open(target, !score && target.listStatus === 'Completed')}
>
  <UserRound class="size-[1em]" />
  {#if detail}Your rating{/if}
  <span><strong class={score ? 'text-(--text)' : ''}>{score ?? '?'}</strong><span class="text-(--text)/55">/10</span></span>
</Button>
