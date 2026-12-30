<script lang="ts">
  import { AlertCircle, X } from '@lucide/svelte';
  import type { AppSession } from '$lib/app/session.svelte';
  import { isTauri } from '$lib/backend/invoke';
  import { Alert, AlertDescription, AlertTitle } from '$lib/ui/alert';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import PlayerTransport from '$lib/pages/player/PlayerTransport.svelte';

  let { controls, trailers, layout }: Pick<AppSession, 'controls' | 'trailers' | 'layout'> = $props();
  const trailerPlayback = $derived(trailers.state);
  const barVisible = $derived(controls.visible || trailerPlayback?.status === 'searching');
  const label = $derived(trailers.fromDiscovery ? 'Discovery trailer' : 'Trailer');
  const trailerPlaybackProgress = $derived(
    trailerPlayback?.duration ? Math.max(0, Math.min(100, (trailerPlayback.time / trailerPlayback.duration) * 100)) : 0
  );
</script>

{#if trailerPlayback}
  <main
    class="absolute z-40 min-h-0 overflow-hidden {layout.inline ? '' : 'inset-0'} {trailers.ready && isTauri() ? 'bg-transparent' : 'bg-black'}"
    style={layout.trailerStyle}
  >
    <section
      bind:this={layout.trailer}
      class="video-surface relative size-full min-h-0 overflow-hidden"
      class:live={trailers.ready}
      class:cursor-none={trailers.ready && !controls.visible}
      aria-label="Trailer player"
      onpointermove={layout.inline ? controls.pointer : undefined}
      onpointerdown={layout.inline ? () => controls.reveal() : undefined}
      onpointerleave={layout.inline ? controls.conceal : undefined}
    >
      {#if trailers.ready}
        <Button
          data-remote-skip
          variant="ghost"
          class="absolute inset-0 z-0 h-auto w-full rounded-none bg-transparent hover:bg-transparent"
          aria-label={trailerPlayback.paused ? 'Play trailer' : 'Pause trailer'}
          onclick={controls.press}
        ></Button>
      {/if}

      {#if trailerPlayback.status === 'searching'}
        <div class="absolute inset-0 z-20 grid place-items-center overflow-hidden bg-black text-white">
          {#if trailerPlayback.thumbnail}
            <RevealImage
              class="absolute inset-0 size-full scale-105 object-cover opacity-35 blur-sm saturate-125"
              src={trailerPlayback.thumbnail}
              alt=""
            />
            <span class="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(0,0,0,0.18),rgba(0,0,0,0.86)_72%)]"></span>
          {/if}
          <div class="relative text-center">
            <Spinner class="mx-auto size-10 border-[3px] border-white/15 border-t-white" />
            <p class="mt-4 text-sm font-medium">Searching YouTube</p>
            <p class="mt-1.5 text-xs text-white/48">The first matching trailer will start automatically</p>
          </div>
        </div>
      {:else if trailerPlayback.status === 'buffering'}
        <div class="pointer-events-none absolute inset-0 z-30 grid place-items-center text-white">
          <span class="grid size-14 place-items-center rounded-full bg-black/45 shadow-xl backdrop-blur-xl">
            <Spinner class="size-7 border-[3px] border-white/15 border-t-white" />
          </span>
        </div>
      {:else if trailerPlayback.status === 'error'}
        <div class="absolute inset-0 z-20 grid place-items-center bg-black p-6">
          <Alert variant="destructive" class="max-w-lg">
            <AlertCircle class="size-5" />
            <AlertTitle>Trailer could not start</AlertTitle>
            <AlertDescription>{trailerPlayback.error}</AlertDescription>
            <Button variant="ghost" size="sm" class="mt-3" onclick={() => void trailers.close()}>
              {trailers.fromDiscovery ? 'Back to Discovery' : 'Back to details'}
            </Button>
          </Alert>
        </div>
      {/if}

      <div
        class="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start gap-4 bg-gradient-to-b from-black/80
          to-transparent p-5 text-white transition-opacity duration-300 {layout.inline ? '' : 'pt-[calc(var(--bar-height)+0.75rem)]'}"
        class:opacity-0={!barVisible}
      >
        <div class="min-w-0 flex-1">
          <span class="text-[10px] uppercase tracking-[0.16em] text-white/50">{label}</span>
          <h2 class="mt-1 max-w-3xl truncate font-medium">{trailerPlayback.mediaTitle || trailerPlayback.title}</h2>
        </div>
        <Button
          variant="ghost" size="icon" aria-label="Close trailer"
          class="pointer-events-auto bg-black/25 text-white hover:bg-white/15 hover:text-white"
          onclick={() => void trailers.close()}
        >
          <X class="size-4" />
        </Button>
      </div>

      {#if trailers.ready}
        <PlayerTransport
          currentTime={trailerPlayback.time}
          duration={trailerPlayback.duration}
          progress={trailerPlaybackProgress}
          paused={trailerPlayback.paused}
          muted={trailerPlayback.muted}
          volume={trailerPlayback.volume}
          fullscreenMode={layout.fullscreen}
          visible={controls.visible}
          playbackLabel="Trailer"
          onTogglePlayback={controls.toggle}
          onSeekRelative={controls.seekRelative}
          onSeekAbsolute={controls.seekAbsolute}
          onToggleMute={controls.toggleMute}
          onChangeVolume={controls.changeVolume}
          onToggleFullscreen={() => layout.toggleFullscreen()}
        />
      {/if}
    </section>
  </main>
{/if}
