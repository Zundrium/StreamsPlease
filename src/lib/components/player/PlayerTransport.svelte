<script lang="ts">
  import type { Snippet } from 'svelte';
  import {
    FastForward,
    Maximize,
    Minimize,
    PanelTopClose,
    PanelTopOpen,
    Pause,
    Play,
    Rewind,
    SkipForward,
    Volume2,
    VolumeX
  } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Slider } from '$lib/components/ui/slider';
  import PlayerTimeline from '$lib/components/player/PlayerTimeline.svelte';
  import { introSkipTarget } from '$lib/player/episode-segments';
  import type { EpisodeSegment } from '$lib/types';

  type BufferedRange = {
    start: number;
    end: number;
  };

  let {
    currentTime,
    duration,
    progress,
    paused,
    muted,
    volume,
    theaterMode,
    fullscreenMode,
    visible = true,
    bufferedRanges = [],
    segments = [],
    playbackLabel = 'Playback',
    transportLocked = false,
    onTogglePlayback,
    onSeekRelative,
    onSeekAbsolute,
    onSkipIntro,
    onToggleMute,
    onChangeVolume,
    onToggleTheater,
    onToggleFullscreen,
    secondaryControls
  }: {
    currentTime: number;
    duration: number;
    progress: number;
    paused: boolean;
    muted: boolean;
    volume: number;
    theaterMode: boolean;
    fullscreenMode: boolean;
    visible?: boolean;
    bufferedRanges?: BufferedRange[];
    segments?: EpisodeSegment[];
    playbackLabel?: string;
    transportLocked?: boolean;
    onTogglePlayback: () => void | Promise<void>;
    onSeekRelative: (seconds: number) => void | Promise<void>;
    onSeekAbsolute: (percent: number) => void | Promise<void>;
    onSkipIntro?: (seconds: number) => void;
    onToggleMute: () => void | Promise<void>;
    onChangeVolume: (volume: number) => void | Promise<void>;
    onToggleTheater?: () => void | Promise<void>;
    onToggleFullscreen: () => void | Promise<void>;
    secondaryControls?: Snippet;
  } = $props();

  const introEnd = $derived(visible && !transportLocked && onSkipIntro
    ? introSkipTarget(currentTime, segments)
    : undefined);
</script>

<div
  class="player-chrome absolute inset-x-0 bottom-0 z-20 space-y-2 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3 pb-3 pt-10 text-white transition-opacity duration-300 sm:space-y-3 sm:px-5 sm:pb-4 sm:pt-16 {visible ? 'opacity-100' : 'pointer-events-none opacity-0'}"
  onclick={(event) => event.stopPropagation()}
  role="presentation"
>
  {#if introEnd !== undefined}
    <Button
      class="absolute top-0 right-3 gap-2 bg-white text-black shadow-lg hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:top-2 sm:right-5"
      onclick={() => onSkipIntro?.(introEnd)}
    >Skip intro <SkipForward class="size-4" fill="currentColor" aria-hidden="true" /></Button>
  {/if}
  <PlayerTimeline
    {currentTime} {duration} {progress} {bufferedRanges} {segments}
    {playbackLabel} {transportLocked} {visible} {onSeekAbsolute}
  />

  <div class="flex flex-col items-center justify-between gap-2 min-[35rem]:flex-row sm:gap-3">
    <div class="flex min-w-0 items-center gap-2 min-[35rem]:gap-1">
      <Button
        variant="ghost"
        size="icon"
        class="text-white hover:bg-white/10 hover:text-white"
        aria-label="Back 10 seconds"
        disabled={transportLocked}
        onclick={() => void onSeekRelative(-10)}
      ><Rewind class="size-4" /></Button>
      <Button
        size="icon"
        class="size-11 bg-white text-black hover:bg-white/85"
        aria-label={paused ? `Play ${playbackLabel.toLowerCase()}` : `Pause ${playbackLabel.toLowerCase()}`}
        onclick={() => void onTogglePlayback()}
      >
        {#if paused}<Play class="size-5" fill="currentColor" />{:else}<Pause class="size-5" fill="currentColor" />{/if}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="text-white hover:bg-white/10 hover:text-white"
        aria-label="Forward 10 seconds"
        disabled={transportLocked}
        onclick={() => void onSeekRelative(10)}
      ><FastForward class="size-4" /></Button>
      <Button
        variant="ghost"
        size="icon"
        class="text-white hover:bg-white/10 hover:text-white"
        aria-label={muted ? 'Unmute' : 'Mute'}
        onclick={() => void onToggleMute()}
      >
        {#if muted}<VolumeX class="size-4" />{:else}<Volume2 class="size-4" />{/if}
      </Button>
      <Slider
        type="single"
        value={muted ? 0 : volume}
        max={100}
        step={1}
        aria-label="Volume"
        class="hidden min-w-16 md:flex data-[orientation=horizontal]:w-24 lg:data-[orientation=horizontal]:w-40 [&_[data-slot=slider-track]]:bg-white/20 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:bg-white"
        onValueChange={(value) => void onChangeVolume(Number(value))}
      />
      {#if transportLocked}
        <span class="ml-2 truncate text-xs text-white/55 max-lg:sr-only">The host controls seeking and speed</span>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-1 max-[35rem]:w-full max-[35rem]:max-w-sm max-[35rem]:justify-evenly">
      {@render secondaryControls?.()}
      {#if onToggleTheater}
        <Button
          variant="ghost"
          size="icon"
          class="text-white hover:bg-white/10 hover:text-white"
          aria-label={theaterMode ? 'Close theater mode' : 'Open theater mode'}
          aria-pressed={theaterMode}
          onclick={() => void onToggleTheater()}
        >
          {#if theaterMode}
            <PanelTopOpen class="size-4" />
          {:else}
            <PanelTopClose class="size-4" />
          {/if}
        </Button>
      {/if}
      <Button
        variant="ghost"
        size="icon"
        class="text-white hover:bg-white/10 hover:text-white {onToggleTheater ? '' : 'size-11 bg-white/20'}"
        aria-label={fullscreenMode ? 'Exit full screen' : 'Full screen'}
        aria-pressed={fullscreenMode}
        onclick={() => void onToggleFullscreen()}
      >
        {#if fullscreenMode}<Minimize class="size-4" />{:else}<Maximize class="size-4" />{/if}
      </Button>
    </div>
  </div>
</div>
