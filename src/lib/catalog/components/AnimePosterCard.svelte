<script lang="ts">
  import { Button } from '$lib/ui/button';
  import { untrack, type Snippet } from 'svelte';
  import { isTelevision } from '$lib/backend/invoke';
  import { whenNear } from '$lib/catalog/components/near-view';
  import { Film, Star } from '@lucide/svelte';
  import { Badge } from '$lib/ui/badge';
  import type { AiringBadge } from '$lib/catalog/airing';
  import { posterPreview } from '$lib/catalog/poster-preview';
  import SeriesMenu from '$lib/social/components/SeriesMenu.svelte';
  import WatchingBadge from '$lib/social/components/WatchingBadge.svelte';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import PosterRankBadge from '$lib/catalog/components/PosterRankBadge.svelte';
  import TasteIndicator from '$lib/catalog/components/TasteIndicator.svelte';
  import type { AniListSeasonShow } from '$lib/catalog/types';
  import type { DiscoveryVerdict } from '$lib/library/types';

  let {
    title,
    slug,
    anilistId,
    imageUrl = '',
    fallbackImageUrl,
    hoverDetails,
    detail = false,
    reveal = true,
    eager = detail,
    verdict,
    airing,
    source = '',
    notice = '',
    rank,
    score,
    onOpen,
    footer,
    footerSpace = ''
  }: {
    title: string;
    slug: string;
    anilistId?: number;
    imageUrl?: string;
    fallbackImageUrl?: string;
    hoverDetails?: Pick<AniListSeasonShow, 'description' | 'genres'>;
    detail?: boolean;
    reveal?: boolean;
    eager?: boolean;
    verdict?: DiscoveryVerdict;
    airing?: AiringBadge;
    source?: string;
    notice?: string;
    rank?: number;
    score?: number;
    onOpen?: () => void;
    footer?: Snippet;
    footerSpace?: string;
  } = $props();

  const podium = ['gold', 'silver', 'bronze'] as const;
  const preview = $derived(!isTelevision() && hoverDetails ? posterPreview(hoverDetails) : undefined);
  let near = $state(untrack(() => eager) || !isTelevision());
  let mouseOver = $state(false);
  let back = $state<HTMLSpanElement>();
  const series = $derived({ title, slug, anilistId, imageUrl });
  const titleRow = $derived(rank ? 'row-start-2' : 'row-start-1');
  const posterRow = $derived(rank ? 'row-start-1 row-end-2' : 'row-start-2 row-end-3');
  const badgeStyle = 'max-w-full bg-black/80 px-2 py-1 text-[clamp(0.6875rem,5.2cqw,0.8125rem)] font-semibold leading-tight text-white shadow-md backdrop-blur-md @min-[12rem]:px-2.5';

  function awaitView(article: Element) {
    if (untrack(() => near)) return;
    return whenNear(article.parentElement!, () => (near = true));
  }
</script>

{#snippet rating(value: number)}
  <span class="inline-flex shrink-0 items-center gap-[1.7cqw] font-semibold whitespace-nowrap tabular-nums" role="img" aria-label={`Average score ${value} percent`}>
    <Star class="size-[1em] fill-amber-300 text-amber-300" strokeWidth={1.5} />{value}%
  </span>
{/snippet}

<SeriesMenu
  {series}
  ready={near && !isTelevision()}
  class="poster-card @container grid grid-cols-1 {rank ? 'grid-rows-[auto_1fr_auto]' : 'grid-rows-[1fr_auto_auto]'} {near ? '' : 'card-waiting'}"
  actionPosition="right-2 bottom-2 @min-[12rem]:right-3 @min-[12rem]:bottom-3 {posterRow}"
>
  <article
    {@attach awaitView}
    class="relative row-span-3 grid min-w-0 grid-cols-1 grid-rows-subgrid text-center"
    class:can-flip={!!preview}
    class:flipped={!!preview && mouseOver}
    onpointerenter={(event) => {
      mouseOver = !!preview && event.pointerType === 'mouse';
      if (mouseOver && back) back.scrollTop = 0;
    }}
    onpointerleave={() => mouseOver = false}
    onpointercancel={() => mouseOver = false}
  >
    {#if onOpen}
      <Button variant="surface"
        class="card-open-button relative col-start-1 row-span-3 row-start-1 z-10 grid cursor-pointer grid-rows-subgrid focus-visible:outline-none"
        aria-label={`Open ${title}`}
        onclick={onOpen}
      >
        <span class={titleRow} {title}></span>
        {#if preview}
          <span
            bind:this={back}
            class="poster-back absolute inset-0 col-span-1 col-start-1 block overflow-y-auto bg-(--bg-elevated) text-left {posterRow}"
            aria-hidden="true"
          >
            {#if preview.genres.length}
              <span class="mb-[5cqw] flex flex-wrap gap-[2cqw]">
                {#each preview.genres as genre (genre)}
                  <Badge class="max-w-full bg-chart-1/14 px-[3.6cqw] py-[1.4cqw] text-[clamp(0.6875rem,5.2cqw,0.8125rem)] font-medium wrap-anywhere text-(--text)">{genre}</Badge>
                {/each}
              </span>
            {/if}
            <span class="block wrap-anywhere text-(--text)/85">
              {preview.summary || 'No synopsis available.'}
            </span>
          </span>
        {/if}
      </Button>
    {/if}

    {#if !detail}
      <header class="col-start-1 min-w-0 py-2 {titleRow} {rank ? 'flex items-start gap-2 text-left' : 'my-auto px-2'}">
        <h2 class="min-w-0 flex-1 line-clamp-4 font-semibold tracking-tight wrap-anywhere">{title}</h2>
        {#if rank && score}
          {@render rating(score)}
        {/if}
      </header>
    {/if}

    <div class="poster-front relative col-start-1 grid w-full grid-cols-1 self-start {posterRow}">
      <div class="poster-frame poster-art media-placeholder col-start-1 row-start-1 w-full self-start" class:arch={!!rank}>
        {#if near && imageUrl}
          <RevealImage
            src={imageUrl}
            fallbackSrc={fallbackImageUrl}
            alt=""
            loading={detail ? 'eager' : 'lazy'}
            fetchpriority={detail ? 'high' : 'auto'}
            {reveal}
            class="peer"
          />
        {/if}
        {#if near}
          <span class="absolute inset-0 grid place-items-center peer-data-[image-state=ready]:hidden">
            <Film class="size-8 text-(--text)/22" />
          </span>
        {/if}
      </div>
      {#if near}
        <div class="poster-badges pointer-events-none absolute bottom-2 left-2 right-12 flex flex-col items-start gap-1 @min-[12rem]:bottom-3 @min-[12rem]:left-3 @min-[12rem]:right-14 @min-[12rem]:gap-1.5">
          <TasteIndicator {verdict} class="@max-[12rem]:size-7" />
          {#if airing}
            <Badge class="{badgeStyle} justify-center text-balance">
              <span class="size-1.5 shrink-0 rounded-full {airing === 'Airing' ? 'bg-emerald-400' : 'bg-amber-300'}" aria-hidden="true"></span>
              {airing}
            </Badge>
          {/if}
          {#if source && (detail || !isTelevision())}
            <Badge class={badgeStyle}>{source}</Badge>
          {/if}
          <WatchingBadge {series} class="{badgeStyle} pointer-events-auto rounded-2xl hover:bg-black" />
        </div>
        {#if rank}
          <PosterRankBadge {rank} finish={podium[rank - 1] ?? 'platinum'} />
        {/if}
      {/if}
    </div>

    {#if !detail}
      <footer class="col-start-1 row-start-3 min-w-0 [&>button]:mt-2">
        {#if (!rank && score) || notice}
          <div class="flex min-h-7 flex-wrap items-center justify-center gap-x-2 gap-y-1 px-1 pt-2 pb-1 text-[clamp(0.75rem,5.3cqw,1rem)]">
            {#if !rank && score}
              {@render rating(score)}
            {/if}
            {#if notice}
              <span class="text-xs text-(--text)/65">{notice}</span>
            {/if}
          </div>
        {/if}
        {#if footer && near}
          {@render footer()}
        {:else if footer}
          <div class={footerSpace}></div>
        {/if}
      </footer>
    {/if}
  </article>
</SeriesMenu>

<style>
  :global(.card-waiting) {
    content-visibility: auto;
    contain-intrinsic-height: auto 24rem;
  }

  @media (width >= 80rem) {
    :global(.card-waiting) {
      contain-intrinsic-height: auto 16rem;
    }
  }

  article {
    --rank-size: clamp(2.75rem, 28cqw, 6rem);
  }

  :global([data-television]) article { --rank-size: 34cqw; }
  :global([data-television]) .poster-badges { inset: auto .35rem .35rem; }
  :global([data-television]) .poster-badges :global([data-slot='badge']) {
    font-size: .625rem;
    padding: .15rem .3rem;
    overflow: hidden;
  }
  :global([data-television]) header {
    font-size: .75rem;
    padding: .25rem 0;
    flex-direction: column;
    gap: .25rem;
  }
  :global([data-television]) header h2 {
    -webkit-line-clamp: 2;
    line-clamp: 2;
    height: 2lh;
    flex: none;
  }

  .poster-frame {
    border-radius: min(6cqw, 1rem);
  }

  .can-flip .poster-front,
  .poster-back {
    backface-visibility: hidden;
  }

  .poster-back {
    border: 2px solid var(--chart-1);
    border-radius: min(6cqw, 1rem);
    padding: 6cqw 6cqw 3rem;
    font-size: clamp(0.8125rem, 5.8cqw, 0.9375rem);
    line-height: 1.5;
    transform: perspective(55rem) rotateY(180deg);
  }

  .flipped .poster-front {
    transform: perspective(55rem) rotateY(-180deg);
  }

  .flipped .poster-back {
    transform: perspective(55rem) rotateY(0);
  }

  @media (prefers-reduced-motion: no-preference) {
    .can-flip .poster-front,
    .poster-back {
      transition: transform 320ms cubic-bezier(0.22, 0.61, 0.36, 1);
    }

    .flipped .poster-front,
    .flipped .poster-back {
      transition-delay: 180ms;
    }
  }

  .poster-frame.arch {
    margin-top: calc(var(--rank-size) / 2);
    border-top-left-radius: 50cqw;
    border-top-right-radius: 50cqw;
  }

  header {
    font-size: clamp(0.8125rem, 5cqw, 0.875rem);
    line-height: 1.28em;
  }

  .poster-frame::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 3px solid transparent;
    border-radius: inherit;
    pointer-events: none;
  }

  @media (prefers-reduced-motion: no-preference) {
    .poster-frame::after {
      transition: border-color 150ms ease;
    }
  }

  :global(.poster-card:has(:focus-visible)) .poster-frame::after {
    border-color: var(--chart-1);
  }

  @media (hover: hover) {
    :global(.poster-card:hover) .poster-frame::after {
      border-color: var(--chart-1);
    }
  }
</style>
