<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    CalendarClock, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Film, Star, X
  } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import { decodeEntities, metadataLabel, posterSources, preferredTitle } from '$lib/catalog/presentation';
  import { errorMessage } from '$lib/shared/errors';
  import { seriesDate, seriesProgress } from '$lib/catalog/series';
  import type { SeriesNavigation } from '$lib/catalog/series.svelte';
  import { canMarkSeriesWatched } from '$lib/library/selectors';
  import { getRatings } from '$lib/ratings/store.svelte';
  import type { AniListRelationNode } from '$lib/catalog/types';
  import type { LibraryEntry } from '$lib/library/types';

  let {
    navigation, currentId, currentSlug, entries, currentEntry, onOpen,
    canMarkCurrent, onMarkWatched, watchError, onClose
  }: {
    navigation: SeriesNavigation;
    currentId: number;
    currentSlug?: string;
    entries: LibraryEntry[];
    currentEntry?: LibraryEntry;
    canMarkCurrent: boolean;
    watchError: string;
    onClose: () => void;
    onMarkWatched: (part: AniListRelationNode) => void;
    onOpen: (part: AniListRelationNode) => Promise<void>;
  } = $props();

  const ratings = getRatings();
  let dialog: HTMLDialogElement;
  const parts = $derived(navigation.parts);
  const loadState = $derived(navigation.status);
  let opening = $state<number>();
  let error = $state('');
  let viewport = $state<HTMLDivElement>();
  let width = $state(0);
  let trackWidth = $state(0);
  let left = $state(0);
  let drag: { pointer: number; x: number; left: number } | undefined;
  let dragging = $state(false);
  let dragged = false;
  let centeredAt = 0;
  let browsingWidth = 0;
  let centeredId: number | undefined;
  const overflow = $derived(trackWidth > width + 1);
  const earlier = $derived(left > 1);
  const later = $derived(left + width < trackWidth - 1);
  const index = $derived(parts.findIndex((part) => part.id === currentId));
  const initialIndex = untrack(() => index);
  const rowOffset = $derived(parts.length && navigation.isLoading(parts[0].id) ? initialIndex - index : 0);
  const library = $derived(new Map(entries.map((entry) => [entry.anilistId, entry])));

  onMount(() => {
    dialog.showModal();
    return () => {
      dialog.close();
      navigation.dispose();
    };
  });

  $effect(() => {
    const id = currentId;
    const selected = viewport?.querySelectorAll('li')[index];
    if (!viewport || !width || !trackWidth || !selected || (browsingWidth === width && centeredId === id)) return;
    viewport.scrollLeft = selected.offsetLeft + (selected.offsetWidth - width) / 2;
    centeredAt = viewport.scrollLeft;
    centeredId = id;
    browsingWidth = 0;
  });

  function scrollToPosition(position: number) {
    viewport?.scrollTo({
      left: position,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }

  function move(direction: 1 | -1) {
    const step = viewport?.querySelector('li')?.offsetWidth;
    if (step) scrollToPosition(left + direction * step);
  }

  function startDrag(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    dragged = false;
    if (!viewport || !overflow || event.pointerType === 'touch') return;
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    (button ?? viewport).setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX, left: viewport.scrollLeft };
  }

  function moveDrag(event: PointerEvent) {
    if (!viewport || drag?.pointer !== event.pointerId) return;
    const distance = event.clientX - drag.x;
    if (!dragging && Math.abs(distance) < 5) return;
    dragged = dragging = true;
    browsingWidth = width;
    viewport.scrollLeft = drag.left - distance;
  }

  function endDrag(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    drag = undefined;
    dragging = false;
  }

  function navigate(event: KeyboardEvent, position: number) {
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? parts.length - 1
      : event.key === 'ArrowLeft' ? position - 1 : event.key === 'ArrowRight' ? position + 1 : undefined;
    if (target === undefined) return;
    event.preventDefault();
    viewport?.querySelectorAll<HTMLButtonElement>('.open-title')[target]?.focus({ preventScroll: true });
  }

  function showFocused(button: HTMLElement) {
    if (!viewport || !button.matches(':focus-visible')) return;
    const bounds = viewport.getBoundingClientRect();
    const card = button.closest('li')?.querySelector('.part')?.getBoundingClientRect();
    if (card && (card.left < bounds.left || card.right > bounds.right)) {
      scrollToPosition(viewport.scrollLeft + card.left - bounds.left + (card.width - width) / 2);
    }
  }

  function markWatched(event: MouseEvent & { currentTarget: HTMLElement }, part: AniListRelationNode) {
    if (dragged && event.detail) return;
    event.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('.open-title')?.focus({ preventScroll: true });
    onMarkWatched(part);
  }

  async function open(part: AniListRelationNode) {
    if (part.id === currentId || opening) return;
    opening = part.id;
    error = '';
    try {
      await onOpen(part);
      dialog.close();
    } catch (reason) {
      error = errorMessage(reason);
    } finally {
      opening = undefined;
    }
  }
</script>

<dialog
  bind:this={dialog} aria-labelledby="timeline-title" onclose={onClose}
  class="m-auto max-h-[94dvh] w-fit max-w-[min(96rem,96vw)] min-w-[min(34rem,96vw)] overflow-auto overscroll-contain border-0 bg-transparent p-0 text-white backdrop:bg-black/65 backdrop:backdrop-blur-md"
  onpointerdown={(event) => { if (event.target === dialog) dialog.close(); }}
>
  <nav aria-label="Series timeline" class="text-reveal p-2 sm:p-5">
    <div class="flex min-h-11 items-center justify-between gap-1 pl-2 sm:gap-2">
      <div class="flex items-center gap-2 sm:gap-3">
        <h2 id="timeline-title" class="text-base font-semibold tracking-tight sm:text-xl">Series timeline</h2>
        {#if loadState === 'loading'}
          <Spinner class="size-3.5 motion-reduce:animate-none" aria-label="Finding related titles" />
        {:else if loadState === 'complete'}
          <span class="text-xs whitespace-nowrap text-white/70 tabular-nums sm:text-sm">{index + 1} of {parts.length}</span>
        {/if}
      </div>
      <div class="timeline-controls ml-auto flex items-center gap-1">
        {#if overflow}
          <Button size="icon" variant="ghost" class="size-9 gap-1.5 bg-white/10 text-xs text-white/90 hover:bg-white/20 hover:text-white sm:w-auto sm:px-3" disabled={!earlier}
            aria-label="Show first title" title="Show first title" onclick={() => scrollToPosition(0)}>
            <ChevronFirst class="size-4" /><span class="hidden sm:inline">First title</span>
          </Button>
          <Button size="icon" variant="ghost" class="size-9 bg-white/10 text-white/90 hover:bg-white/20 hover:text-white" disabled={!earlier}
            aria-label="Earlier titles" title="Earlier titles" onclick={() => move(-1)}><ChevronLeft class="size-4" /></Button>
          <Button size="icon" variant="ghost" class="size-9 bg-white/10 text-white/90 hover:bg-white/20 hover:text-white" disabled={!later}
            aria-label="Later titles" title="Later titles" onclick={() => move(1)}><ChevronRight class="size-4" /></Button>
          <Button size="icon" variant="ghost" class="size-9 gap-1.5 bg-white/10 text-xs text-white/90 hover:bg-white/20 hover:text-white sm:w-auto sm:px-3" disabled={!later}
            aria-label="Show last title" title="Show last title" onclick={() => scrollToPosition(trackWidth)}>
            <span class="hidden sm:inline">Last title</span><ChevronLast class="size-4" />
          </Button>
        {/if}
        <Button data-mobile-back size="icon" variant="ghost" class="size-9 bg-white/10 text-white/90 hover:bg-white/20 hover:text-white sm:ml-2" aria-label="Close timeline"
          onclick={() => dialog.close()}><X class="size-4" /></Button>
      </div>
    </div>
    {#if loadState === 'partial'}
      <p class="px-4 text-sm text-white/85" role="status">Some titles may be missing.
        <Button variant="ghost" size="sm" onclick={navigation.retry}>Retry</Button>
      </p>
    {:else if loadState === 'limited'}
      <p class="px-4 text-sm text-white/85" role="status">Open an earlier or later title to see more of the series.</p>
    {/if}
    {#if error}<p class="px-4 text-sm text-red-400" role="alert">{error}</p>{/if}
    {#if watchError}<p class="px-4 text-sm text-red-400" role="alert">{watchError}</p>{/if}
    <div role="group" aria-label="Series titles" data-remote-row
      class="no-scrollbar relative overflow-x-auto overscroll-x-contain select-none" class:earlier class:later
      class:draggable={overflow} class:dragging
      bind:this={viewport} bind:clientWidth={width}
      onpointerdown={startDrag} onpointermove={moveDrag} onpointerup={endDrag}
      onpointercancel={endDrag} onlostpointercapture={endDrag}
      onscroll={(event) => {
        left = event.currentTarget.scrollLeft;
        if (Math.abs(left - centeredAt) > 1) browsingWidth = width;
      }}>
      <ol class="track" aria-busy={loadState === 'loading'} bind:offsetWidth={trackWidth}>
        {#each parts as part, position (part.id)}
          {@const current = part.id === currentId}
          {@const loading = navigation.isLoading(part.id)}
          {@const busy = loading || opening === part.id}
          {@const title = decodeEntities(preferredTitle(part))}
          {@const entry = library.get(part.id) ?? (current && !currentEntry?.anilistId ? currentEntry : undefined)}
          {@const poster = posterSources(part.coverImage?.large, part.coverImage?.extraLarge, entry?.imageUrl)}
          {@const progress = seriesProgress(part, entry, ratings.index, current ? currentSlug : undefined)}
          {@const completed = progress.status === 'Completed'}
          {@const upcoming = part.status === 'NOT_YET_RELEASED'}
          {@const date = seriesDate(part)}
          {@const canMark = current ? canMarkCurrent : !completed &&
            canMarkSeriesWatched(part.status ?? entry?.status, part.episodes ?? entry?.episodeCount, entry?.availableEpisodes.length)}
          <li class:below={(position + rowOffset) % 2 !== 0} class:current>
            <Button variant="surface" class="open-title"
              aria-busy={busy}
              aria-current={current ? 'page' : undefined} aria-disabled={current || !!opening}
              aria-label={`${current ? 'Selected' : 'Open'} ${title}, ${upcoming ? 'Upcoming ' : ''}${date}, ${progress.status}${completed && progress.score ? `, your rating ${progress.score} out of 10` : ''}`}
              {title} onclick={(event) => { if (!dragged || !event.detail) void open(part); }}
              onkeydown={(event) => navigate(event, position)}
              onfocus={(event) => showFocused(event.currentTarget)}>
              <span class="part">
                <span class="info flex items-center">
                  <span class="title line-clamp-2 text-sm leading-[1.2] font-semibold tracking-tight text-balance wrap-anywhere">{title}</span>
                </span>
                <span class="cover poster-art media-placeholder shadow-xl shadow-black/40">
                  {#if poster.imageUrl}
                    <RevealImage class="peer" src={poster.imageUrl} fallbackSrc={poster.fallbackImageUrl}
                      reveal={!loading} loading="lazy" draggable={false} />
                  {/if}
                  {#if opening === part.id}
                    <span class="absolute inset-0 grid place-items-center bg-black/50">
                      <Spinner class="size-6 motion-reduce:animate-none" aria-label="Opening" />
                    </span>
                  {:else}
                    <span aria-hidden="true" class="absolute inset-0 place-items-center bg-white/5 {loading ? 'grid' : 'hidden peer-data-[image-state=loading]:grid'}">
                      <Spinner class="size-6 border-white/20 border-t-white motion-reduce:animate-none" />
                    </span>
                  {/if}
                  {#if !busy}
                    <span class="absolute inset-0 place-items-center {poster.imageUrl ? 'hidden peer-data-[image-state=error]:grid' : 'grid'}">
                      <Film class="size-6 text-white/40" />
                    </span>
                    <span class="status" class:raised={canMark} class:started={progress.status !== 'Not started'}>
                      {progress.status}
                      {#if completed && progress.score}
                        <span class="inline-flex items-center gap-1 font-semibold tabular-nums">
                          <Star class="size-3 fill-chart-3 text-chart-3" />{progress.score}/10
                        </span>
                      {/if}
                    </span>
                    {#if loadState === 'complete'}
                      <span class="label text-reveal">
                        {#if !position}Start here
                        {:else}{String(position + 1).padStart(2, '0')}{#if part.format} · {metadataLabel(part.format)}{/if}
                        {/if}
                      </span>
                    {/if}
                  {/if}
                </span>
              </span>
              <span class="stem"></span>
              <span class="date">{#if upcoming}<CalendarClock class="size-3.5" />{/if}{date}</span>
            </Button>
            {#if canMark && !busy}
              <Button variant="surface" class="mark text-reveal" aria-label={`Mark as watched, ${title}`}
                onfocus={(event) => showFocused(event.currentTarget)}
                onclick={(event) => markWatched(event, part)}>Mark as watched</Button>
            {/if}
          </li>
        {/each}
      </ol>
    </div>
  </nav>
</dialog>

<style>
  .earlier { --left: transparent; }
  .later { --right: transparent; }

  .earlier, .later {
    --fade: min(4rem, 10%);
    mask-image: linear-gradient(to right, var(--left, black), black var(--fade), black calc(100% - var(--fade)), var(--right, black));
  }

  .track {
    --rail: #fff;
    --cover: clamp(6.5rem, 13.5vh, 8.5rem);
    --card-width: clamp(13.5rem, 17cqw, 16rem);
    --step: clamp(8rem, 12cqw, 11rem);
    --pad: 0.6rem;
    --caption: 2.875rem;
    --inset: 0.4375rem;
    --action: 2rem;
    --height: calc(1.5 * var(--cover) + var(--caption));
    --stem: 0.875rem;
    --date: 1.875rem;
    position: relative;
    display: flex;
    width: max-content;
    margin-inline: auto;
    padding: var(--pad) calc(var(--pad) + (var(--card-width) - var(--step)) / 2);
    height: calc(2 * (var(--pad) + var(--height) + var(--stem)) + var(--date));
    color: white;
  }

  .track::before {
    content: '';
    position: absolute;
    pointer-events: none;
    inset-inline: calc(var(--pad) + var(--card-width) / 2);
    top: calc(50% - 0.1875rem);
    height: 0.375rem;
    background: var(--rail);
  }

  .track li {
    position: relative;
    display: flex;
    align-self: flex-start;
    width: var(--step);
    pointer-events: none;
  }

  .track :global(.open-title), .part {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    min-width: 0;
    text-align: center;
    outline: none;
    cursor: pointer;
  }

  .track :global(.open-title), .track :global(.mark) { pointer-events: auto; }
  .track .below { align-self: flex-end; }
  .below :global(.open-title), .below .part { flex-direction: column-reverse; }
  .current :global(.open-title), .current .part { cursor: default; }
  .draggable, .draggable .current :global(.open-title), .draggable .current .part { cursor: grab; }
  .dragging, .dragging .track :global(button), .dragging .track .part { cursor: grabbing; }

  .part { width: var(--card-width); height: var(--height); }
  .info {
    align-items: flex-end;
    height: var(--caption);
    padding-block: 0 0.625rem;
    text-shadow: 0 1px 5px #000, 0 2px 12px #000;
  }
  .below .info { align-items: flex-start; padding-block: 0.625rem 0; }
  .cover { width: var(--cover); border-radius: 0.75rem; background: #191919; }
  .label {
    position: absolute;
    top: var(--inset);
    left: var(--inset);
    padding: 0.2rem 0.55rem;
    border-radius: 999px;
    background: rgb(0 0 0 / 82%);
    font-size: 0.6875rem;
    font-weight: 600;
  }
  .current .cover::after {
    content: '';
    position: absolute;
    inset: 0;
    border: 3px solid var(--chart-1);
    border-radius: inherit;
    pointer-events: none;
  }
  .stem { z-index: 1; width: 0.25rem; height: var(--stem); background: var(--rail); }
  .date {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    height: var(--date);
    min-width: 4.25rem;
    padding-inline: 0.875rem;
    border-radius: 999px;
    background: var(--rail);
    color: #111;
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    z-index: 1;
  }
  .current .date { background: var(--chart-1); color: white; font-weight: 750; }
  .track :global(.mark) {
    position: absolute;
    z-index: 2;
    bottom: calc(var(--date) + var(--stem) + var(--inset));
    right: calc(50% - var(--cover) / 2 + var(--inset));
    display: grid;
    place-items: center;
    width: calc(var(--cover) - 2 * var(--inset));
    height: var(--action);
    border-radius: 999px;
    background: rgb(0 0 0 / 85%);
    font-size: clamp(0.65rem, 1.3vh, 0.75rem);
    line-height: 1.1;
    font-weight: 600;
    color: white;
    cursor: pointer;
  }
  .below :global(.mark) { bottom: calc(var(--caption) + var(--inset)); }
  .status {
    position: absolute;
    right: var(--inset);
    bottom: var(--inset);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.125rem;
    width: calc(var(--cover) - 2 * var(--inset));
    border-radius: 0.55rem;
    padding: 0.35rem 0;
    background: rgb(0 0 0 / 90%);
    color: white;
    font-size: 0.75rem;
    font-weight: 500;
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
  }

  .track :global(.open-title:focus-visible .cover), .track :global(.mark:focus-visible),
  .timeline-controls :global([data-slot='button']:focus-visible) { outline: 2px solid white; outline-offset: 3px; }

  .status.raised { bottom: calc(var(--action) + var(--inset) + 0.25rem); }
  li:focus-within .status { opacity: 1; visibility: visible; }
  @media (hover: hover) {
    li:hover .status { opacity: 1; visibility: visible; }
    .track :global(.mark:hover) { background: white; color: black; }
    .track :global(.open-title:hover .cover) { filter: brightness(1.12); }
  }

  @media (hover: none) {
    .status.started { opacity: 1; visibility: visible; }
  }

  @media (prefers-reduced-motion: no-preference) {
    .cover, .track :global(.mark), .status { transition: opacity 140ms, filter 140ms, background 140ms, color 140ms; }
  }

  @media (max-width: 24rem) {
    .track { --step: 7.5rem; }
    .date { font-size: 0.75rem; padding-inline: 0.5rem; }
    .timeline-controls :global([data-slot='button']) { width: 1.875rem; height: 1.875rem; }
  }

  @media (max-height: 38rem) {
    dialog { max-height: 96dvh; }
    nav { padding-block: 0.375rem; }
    .track {
      --cover: clamp(3.25rem, 30dvh - 3.5rem, 5.75rem);
      --caption: 2.25rem;
      --stem: 0.375rem;
      --date: 1.5rem;
      --pad: 0.25rem;
      --inset: 0.25rem;
      --action: 1.875rem;
    }
    .info { padding-bottom: 0.375rem; }
    .below .info { padding-top: 0.375rem; }
    .title { font-size: 0.75rem; }
    .track :global(.mark) { font-size: 0.625rem; border-radius: 0.5rem; text-wrap: balance; }
    .label { font-size: 0.5625rem; padding: 0.125rem 0.25rem; }
    .status { font-size: clamp(0.5rem, 2.3dvh, 0.6875rem); padding-block: 0.125rem; }
  }
</style>
