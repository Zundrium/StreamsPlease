<script lang="ts">
  import RevealFrame from '$lib/ui/media/RevealFrame.svelte';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import { Clapperboard, Play, RectangleHorizontal } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { isDesktop, isTelevision, openTrailerPage } from '$lib/backend/invoke';
  import { decodeEntities, posterUrl } from '$lib/catalog/presentation';
  import { trailerLinks } from '$lib/catalog/media';
  import { youtubeTrailerSearchPageUrl } from '$lib/player/trailers/links';
  import type { ShowDetails } from '$lib/catalog/types';
  import { type TrailerPlaybackRequest, trailerRequest } from '$lib/player/trailers/request';
  import { onDestroy } from 'svelte';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';

  let { details, presentedCandidateKey, detailsReady, mediaRevealReady, autoplay, revision, onPlayTrailer }: {
    details: ShowDetails;
    presentedCandidateKey: string;
    detailsReady: boolean;
    mediaRevealReady: boolean;
    autoplay: boolean;
    revision: number;
    onPlayTrailer: CatalogDetailsActions['onPlayTrailer'];
  } = $props();

  let trailerSurface = $state<HTMLElement | null>(null);
  let trailerTheaterMode = $state(false);
  let trailerSearchError = $state('');
  let autoplayed = $state('');
  let started = $state('');
  let playing = '';
  let disposed = false;
  const playbackKey = $derived(`${revision}:${presentedCandidateKey}`);
  const links = $derived(trailerLinks(details.trailer, typeof window === 'undefined' ? '' : window.location.origin));
  const embedUrl = $derived.by(() => {
    const url = links.embedUrl;
    if (!url || (autoplayed !== playbackKey && started !== playbackKey)) return url;
    return `${url}${url.includes('?') ? '&' : '?'}autoplay=1${started === playbackKey ? '' : '&mute=1'}`;
  });
  let trailerThumbnail = $derived.by(() => {
    if (details?.trailer?.thumbnail) return details.trailer.thumbnail;
    if (details?.trailer?.site.toLowerCase() === 'youtube' && details.trailer.id) {
      return `https://i.ytimg.com/vi/${encodeURIComponent(details.trailer.id)}/hqdefault.jpg`;
    }
    return details?.banner_image_url || posterUrl(details?.image_url || '');
  });

  const request = $derived(trailerRequest(details.title, trailerThumbnail, trailerSurface ?? undefined));

  onDestroy(() => (disposed = true));

  $effect(() => {
    if (!detailsReady) trailerTheaterMode = false;
  });

  $effect(() => {
    const key = playbackKey;
    if (!autoplay || !detailsReady || autoplayed === key || playing === key) return;
    if (!isDesktop()) {
      if (links.embedUrl) autoplayed = key;
    } else if (request.url && trailerSurface?.isConnected) {
      void autoplayTrailer(key, request);
    }
  });

  async function autoplayTrailer(key: string, selected: TrailerPlaybackRequest) {
    playing = key;
    try {
      await onPlayTrailer(selected);
      if (!disposed && playbackKey === key) autoplayed = key;
    } catch {
      if (!disposed && playbackKey === key) trailerSearchError = presentedCandidateKey;
    } finally {
      if (playing === key) playing = '';
    }
  }

  async function searchTrailer() {
    trailerSearchError = '';
    const key = presentedCandidateKey;
    try {
      await openTrailerPage(youtubeTrailerSearchPageUrl(details.title));
    } catch {
      if (!disposed) trailerSearchError = key;
    }
  }
</script>

<svelte:window onkeydown={event => { if (event.key === 'Escape') trailerTheaterMode = false; }} />

<div
  bind:this={trailerSurface}
  data-remote-layer={trailerTheaterMode || undefined}
  class="mt-6 {trailerTheaterMode ? 'fixed inset-0 z-[100]' : 'relative aspect-video w-full overflow-hidden bg-black text-white'}"
>
  <section
    class="size-full overflow-hidden bg-black text-white"
    aria-label={trailerTheaterMode ? 'Trailer theater mode' : 'Trailer'}
  >
    {#if embedUrl && isTelevision() && started !== playbackKey}
      <Button size="sm" class="absolute bottom-3 left-3 z-10 gap-2 shadow-lg" onclick={() => (started = playbackKey)}>
        <Play class="size-4" fill="currentColor" /> Play trailer
      </Button>
    {/if}
    {#if embedUrl && !isDesktop()}
      <Button
        variant="ghost"
        size="icon"
        class="absolute bottom-1.5 right-12 z-10 size-9 bg-black/45 text-white/85 shadow-lg backdrop-blur hover:bg-black/75 hover:text-white aria-pressed:bg-white/20"
        aria-label={trailerTheaterMode ? 'Close trailer theater mode' : 'Open trailer theater mode'}
        aria-pressed={trailerTheaterMode} data-mobile-back={trailerTheaterMode ? true : undefined}
        onclick={() => (trailerTheaterMode = !trailerTheaterMode)}
      >
        <RectangleHorizontal class="size-[1.15rem]" strokeWidth={trailerTheaterMode ? 2.8 : 2} />
      </Button>
    {/if}
    {#if request.url && isDesktop()}
      <Button variant="surface"
        class="group relative size-full overflow-hidden text-white"
        aria-label={`Play trailer for ${decodeEntities(details.title)}`}
        onclick={() => void onPlayTrailer(request)}
      >
        {#if request.thumbnail}
          <RevealImage class="size-full object-cover opacity-75 transition duration-300 group-hover:scale-[1.02] group-hover:opacity-90" src={request.thumbnail} alt="" reveal={mediaRevealReady} />
        {/if}
        <span class="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-black/20"></span>
        <span class="absolute inset-0 grid place-items-center">
          <span class="grid size-16 place-items-center rounded-full bg-white text-black shadow-2xl transition group-hover:scale-105"><Play class="ml-1 size-7" fill="currentColor" /></span>
        </span>
        <span class="absolute inset-x-0 bottom-0 px-5 py-4 text-left text-sm font-medium">Play trailer</span>
      </Button>
    {:else if embedUrl}
      <RevealFrame
        class="size-full border-0"
        src={embedUrl}
        title={`${decodeEntities(details.title)} trailer`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerpolicy="strict-origin-when-cross-origin"
        allowfullscreen
        reveal={mediaRevealReady}
      />
    {:else}
      <div class="grid size-full place-items-center px-8 text-center">
        <div class="grid justify-items-center gap-2">
          <Clapperboard class="size-6 text-white/55" />
          <h3 class="font-medium">No trailer found</h3>
          <Button size="sm" variant="ghost" onclick={() => void searchTrailer()}>
            Search YouTube
          </Button>
          {#if trailerSearchError === presentedCandidateKey}
            <p class="text-xs text-white/70" role="alert">Couldn’t open YouTube.</p>
          {/if}
        </div>
      </div>
    {/if}
  </section>
</div>
