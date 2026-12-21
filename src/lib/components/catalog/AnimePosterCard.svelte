<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Film } from '@lucide/svelte';
  import SeriesMenu from '$lib/components/social/SeriesMenu.svelte';
  import WatchingBadge from '$lib/components/social/WatchingBadge.svelte';
  import { Badge } from '$lib/components/ui/badge';
  import RevealImage from '$lib/components/shared/RevealImage.svelte';
  import AiringBar from '$lib/components/catalog/AiringBar.svelte';
  import TasteIndicator from '$lib/components/catalog/TasteIndicator.svelte';
  import { scoreHue } from '$lib/catalog/presentation';
  import type { DiscoveryVerdict } from '$lib/types';

  let {
    title,
    slug,
    anilistId,
    imageUrl = '',
    verdict,
    bottomLeft = '',
    bottomRight = '',
    airingAt,
    notice = '',
    rank,
    score,
    onOpen,
    bottomLeftContent,
    posterOverlay,
    footer
  }: {
    title: string;
    slug: string;
    anilistId?: number;
    imageUrl?: string;
    verdict?: DiscoveryVerdict;
    bottomLeft?: string;
    bottomRight?: string;
    airingAt?: number;
    notice?: string;
    rank?: number;
    score?: number;
    onOpen?: () => void;
    bottomLeftContent?: Snippet;
    posterOverlay?: Snippet;
    footer?: Snippet;
  } = $props();

  let series = $derived({ title, slug, anilistId, imageUrl });

  const rankMetals = [
    { fill: '#e9b730, #c98a06 55%, #7d5200', tint: '245 180 30' },
    { fill: '#b9c1ce, #8892a3 55%, #596373', tint: '215 224 238' },
    { fill: '#d98f5f, #b0622f 55%, #74401c', tint: '225 125 65' }
  ];
  const plainMetal = { fill: '#6f7888, #414a59 55%, #232a36', tint: '140 150 170' };

  let rankMetal = $derived(rank ? rankMetals[rank - 1] ?? plainMetal : plainMetal);
</script>

<div class="row-span-2 grid min-w-0 grid-rows-subgrid gap-y-0">
  {#if airingAt}
    <AiringBar {airingAt} />
  {/if}
<SeriesMenu {series} class="row-start-2 only:row-span-2 only:self-end">
<article class="group relative min-w-0">
  {#if onOpen}
    <button
      type="button"
      class="card-open-button absolute inset-0 z-0 rounded-xl focus-visible:outline-none"
      aria-label={`Open ${title}`}
      onclick={onOpen}
    ></button>
  {/if}

  <div
    class="poster-frame pointer-events-none relative z-10 block aspect-[2/3] overflow-hidden rounded-xl bg-(--text)/5 ring-1 ring-white/6"
  >
    {#if imageUrl}
      <RevealImage
        src={imageUrl}
        alt=""
        loading="lazy"
        class="peer size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
      />
    {/if}
    <span class="absolute inset-0 grid place-items-center peer-data-[image-state=ready]:hidden">
      <Film class="size-8 text-(--text)/22" />
    </span>

    <span class="absolute inset-x-0 bottom-0 {posterOverlay ? 'h-40' : 'h-24'} bg-gradient-to-t from-black/90 to-transparent"></span>

    {#if rank}
      <span
        class="absolute inset-x-0 top-0 h-1/5"
        style:background-image={`linear-gradient(to bottom, rgb(${rankMetal.tint} / 0.4), transparent)`}
      ></span>
    {/if}

    <span class="absolute left-3 top-3 z-10 flex flex-col items-start gap-1.5">
      {#if rank}
        <span
          class="rounded-full px-3 py-1 text-base font-bold leading-6 tabular-nums text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.55)]"
          style:background-image={`linear-gradient(135deg, ${rankMetal.fill})`}
          aria-label={`Ranked number ${rank}`}
        >
          #{rank}
        </span>
      {:else if notice}
        <span class="rounded-full bg-black/65 px-2.5 py-1 text-[10px] font-semibold text-white shadow-lg backdrop-blur-md">
          {notice}
        </span>
      {/if}
      {#if score}
        <span
          class="rounded-full px-2.5 py-1 text-xs font-bold tabular-nums text-white"
          style:background-color={`oklch(0.6 0.19 ${scoreHue(score)})`}
          aria-label={`Average score ${score} percent`}
        >
          {score}%
        </span>
      {/if}
    </span>

    <TasteIndicator
      {verdict}
      class="absolute right-3 top-3 z-10 size-7 [&_svg]:size-3.5"
    />

    <span class="absolute inset-x-3 {posterOverlay ? 'bottom-16' : 'bottom-3'} flex flex-wrap items-end justify-between gap-2 text-[10px] font-medium text-white/78">
      <span class="min-w-0 max-w-full shrink-0">
        {#if bottomLeftContent}
          {@render bottomLeftContent()}
        {:else}
          <span class="block truncate">{bottomLeft}</span>
        {/if}
      </span>
      {#if bottomRight}
        <Badge class="ml-auto max-w-full bg-black/65 px-2.5 py-1 text-[10px] text-white backdrop-blur-md">
          {bottomRight}
        </Badge>
      {/if}
    </span>

    {#if posterOverlay}
      <div class="pointer-events-auto absolute inset-x-0 bottom-0 z-20">
        {@render posterOverlay()}
      </div>
    {/if}
  </div>

  <div class="mt-3 min-h-10 lg:min-h-12">
    <h2 class="pointer-events-none relative z-10 line-clamp-2 text-sm font-medium leading-5 lg:text-base lg:leading-6">
      {title}
    </h2>
    <WatchingBadge {series} />
  </div>

  {#if footer}
    <div class="relative z-10 mt-2">
      {@render footer()}
    </div>
  {/if}
</article>
</SeriesMenu>
</div>

<style>
  .card-open-button:focus-visible ~ .poster-frame {
    box-shadow: 0 0 0 2px var(--chart-1);
  }
</style>
