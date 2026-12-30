<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Check, Film, X } from '@lucide/svelte';
  import { posterSources, preferredTitle } from '$lib/catalog/presentation';
  import { catalogSourceLabel, type CatalogSearchResponse } from '$lib/catalog/providers';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import { Button } from '$lib/ui/button';
  import { Card } from '$lib/ui/card';
  import { Spinner } from '$lib/ui/spinner';
  import { errorMessage } from '$lib/shared/errors';
  import { afterSeriesRecommendations, type RatingSeries } from '$lib/ratings/model';
  import { getRatings } from '$lib/ratings/store.svelte';
  import type { CatalogMedia } from '$lib/catalog/types';
  import type { LibraryEntry } from '$lib/library/types';

  let { series, completed, recommendations = true, libraryEntries, loadRecommendations, onOpen }: {
    series: RatingSeries;
    completed: boolean;
    recommendations?: boolean;
    libraryEntries: LibraryEntry[];
    loadRecommendations: (ids: number[]) => Promise<CatalogSearchResponse>;
    onOpen: (media: CatalogMedia, provider?: string) => void;
  } = $props();

  const ratings = getRatings();
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const current = $derived(ratings.index.find(series));
  let dialog: HTMLDialogElement;
  let done = $state<HTMLButtonElement | null>(null);
  let saved = $state(false);
  let error = $state('');
  let loading = $state(false);
  let provenance = $state.raw<CatalogSearchResponse['provenance']>();
  const source = $derived(catalogSourceLabel(provenance));
  let suggestions = $state.raw<CatalogMedia[]>([]);
  let generation = 0;

  onMount(() => {
    dialog.showModal();
    return () => {
      generation++;
      dialog.close();
    };
  });

  function close(): void {
    ratings.dialog = null;
  }

  function save(score: number | undefined): void {
    error = '';
    try {
      ratings.rate(series, score);
    } catch (reason) {
      error = errorMessage(reason);
      return;
    }
    if (!score || !completed || !recommendations) return close();
    saved = true;
    void recommend();
    void tick().then(() => done?.focus({ preventScroll: true }));
  }

  function startLoading(): number {
    const request = ++generation;
    loading = true;
    error = '';
    return request;
  }

  async function recommend(): Promise<void> {
    const id = current?.anilistId;
    if (!id) return;
    const request = startLoading();
    try {
      const result = await loadRecommendations([id]);
      if (request !== generation) return;
      provenance = result.provenance;
      suggestions = afterSeriesRecommendations(id, result.results, libraryEntries, ratings.index);
    } catch {
      if (request === generation) error = 'Recommendations are unavailable right now.';
    } finally {
      if (request === generation) loading = false;
    }
  }

  function edit(): void {
    generation++;
    loading = saved = false;
    error = '';
    provenance = undefined;
    suggestions = [];
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="rating-title"
  class="m-auto max-h-[90dvh] w-[min(38rem,92vw)] overflow-auto overscroll-contain rounded-3xl bg-transparent p-0 text-(--text) shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
  oncancel={(event) => { event.preventDefault(); close(); }}
>
  <Card class="rating-sheet relative gap-5 p-4 sm:gap-6 sm:p-7">
    <Button
      variant="ghost" size="icon" class="absolute top-5 right-5 size-8"
      aria-label="Close rating dialog" onclick={close}
    ><X class="size-4" /></Button>
    <div class="pr-10">
      <p class="mb-2 flex items-center gap-2 text-sm font-medium text-(--text)/65">
        {#if saved}
          <Check class="size-4 text-emerald-400" /> You rated this series {current?.score}/10
        {:else}
          {completed ? 'Series finished' : 'Your rating'}
        {/if}
      </p>
      <h2 id="rating-title" class="text-2xl font-semibold tracking-tight wrap-anywhere">{series.title}</h2>
    </div>

    {#if saved}
      <section aria-labelledby="recommendations-title">
        <div class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="recommendations-title" class="font-semibold">What to watch next</h3>
          {#if source}<span class="text-xs text-(--text)/55">{source}</span>{/if}
        </div>
        {#if loading}
          <p role="status" class="flex items-center gap-2 text-sm text-(--text)/65"><Spinner class="size-4" /> Finding similar series…</p>
        {:else if error}
          <div class="flex flex-wrap items-center justify-between gap-3">
            <p class="text-sm text-(--text)/65" role="status">{error}</p>
            <Button size="sm" variant="ghost" onclick={() => void recommend()}>Try again</Button>
          </div>
        {:else if suggestions.length}
          <div class="grid grid-cols-2 items-start gap-3 min-[35rem]:grid-cols-4">
            {#each suggestions as item (item.id)}
              {@const title = preferredTitle(item)}
              {@const cover = posterSources(item.coverImage?.extraLarge, item.coverImage?.large)}
              <Button variant="surface" class="group rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-chart-1"
                aria-label={`Open ${title}`} {title}
                onclick={() => { close(); onOpen(item, provenance?.label); }}
              >
                <span class="suggestion-cover poster-art media-placeholder mx-auto block w-full rounded-xl group-hover:ring-2 group-hover:ring-chart-1">
                  {#if cover.imageUrl}
                    <RevealImage src={cover.imageUrl} fallbackSrc={cover.fallbackImageUrl} alt="" class="peer" />
                  {/if}
                  <span class="absolute inset-0 grid place-items-center peer-data-[image-state=ready]:hidden"><Film class="size-6 text-(--text)/25" /></span>
                </span>
                <span class="mt-2 line-clamp-2 text-center text-sm font-medium wrap-anywhere">{title}</span>
              </Button>
            {/each}
          </div>
        {:else}
          <p role="status" class="text-sm text-(--text)/65">No new suggestions for this series yet.</p>
        {/if}
      </section>
      <div class="suggestion-actions sticky bottom-0 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 bg-(--bg-elevated) px-4 pt-2 pb-4 sm:-mx-7 sm:-mb-7 sm:px-7 sm:pb-7">
        <Button variant="ghost" onclick={edit}>Change rating</Button>
        <Button bind:ref={done} onclick={close}>Done</Button>
      </div>
    {:else}
      <fieldset>
        <legend class="mb-3 text-sm font-medium">How would you rate this series?</legend>
        <div class="grid grid-cols-5 gap-2 min-[600px]:grid-cols-10">
          {#each values as score}
            <Button
              variant={current?.score === score ? 'default' : 'ghost'}
              class="h-11 rounded-xl px-0 text-base font-semibold tabular-nums hover:bg-chart-1 hover:text-white focus-visible:outline-2 focus-visible:outline-chart-1"
              aria-label={`${score} out of 10`}
              aria-pressed={current?.score === score}
              onclick={() => save(score)}
            >{score}</Button>
          {/each}
        </div>
        <div class="mt-2 flex justify-between text-xs text-(--text)/55"><span>Awful</span><span>Masterpiece</span></div>
        {#if error}<p class="mt-3 text-sm text-destructive" role="alert">{error}</p>{/if}
      </fieldset>
      <div class="flex flex-wrap items-center justify-between gap-2">
        {#if current}
          <Button variant="ghost" onclick={() => save(undefined)}>Clear rating</Button>
        {:else}
          <p class="text-xs text-(--text)/55">You can rate it later.</p>
        {/if}
        <Button variant="ghost" onclick={close}>{completed ? 'Not now' : 'Cancel'}</Button>
      </div>
    {/if}
  </Card>
</dialog>

<style>
  .suggestion-cover {
    max-width: max(3rem, 30dvh - 3.5rem);
  }

  @media (width < 35rem) {
    .suggestion-cover {
      max-width: clamp(3rem, 26dvh - 5rem, 7.5rem);
    }
  }

  @media (height < 40rem) {
    dialog :global(.rating-sheet) {
      gap: 0.75rem;
      padding: 1rem;
    }

    h2 {
      font-size: 1.25rem;
      line-height: 1.25;
    }

    .suggestion-actions {
      margin: 0 -1rem -1rem;
      padding: 0.25rem 1rem 1rem;
    }
  }
</style>
