<script lang="ts">
  import { Slider } from '$lib/ui/slider';
  import { isTelevision } from '$lib/backend/invoke';
  import { Held } from '$lib/player/controls/held.svelte';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import type { EpisodeSegment } from '$lib/player/types';

  let { currentTime, duration, progress, bufferedRanges, segments, playbackLabel, transportLocked, visible, onSeekAbsolute }: {
    currentTime: number;
    duration: number;
    progress: number;
    bufferedRanges: Array<{ start: number; end: number }>;
    segments: EpisodeSegment[];
    playbackLabel: string;
    transportLocked: boolean;
    visible: boolean;
    onSeekAbsolute: (percent: number) => void | Promise<void>;
  } = $props();

  const TIMELINE_STEP = 0.05;
  const FADE_MS = 300;

  let focused = $state(false);
  let bufferMoves = $state(false);
  const held = () => !visible && !focused;
  const shownTime = new Held(held, () => currentTime);
  const shownProgress = new Held(held, () => progress);
  const shownRanges = new Held(held, () => bufferedRanges);

  function normalizeTimelineValue(value: number): number {
    const clamped = Math.max(0, Math.min(100, value));
    const stepsPerPercent = 1 / TIMELINE_STEP;
    return Math.round(clamped * stepsPerPercent) / stepsPerPercent;
  }

  let timelineValue = $state(0);
  let scrubbing = $state(false);
  let displayedTime = $derived(
    scrubbing && duration > 0 ? (timelineValue / 100) * duration : shownTime.current
  );

  $effect(() => {
    if (!scrubbing) timelineValue = normalizeTimelineValue(shownProgress.current);
  });

  $effect(() => {
    if (!visible || isTelevision()) return;
    const timer = setTimeout(() => (bufferMoves = true), FADE_MS);
    return () => {
      clearTimeout(timer);
      bufferMoves = false;
    };
  });

  function previewSeek(value: number) {
    timelineValue = normalizeTimelineValue(Number(value));
    scrubbing = true;
  }

  function commitSeek(value: number) {
    const target = normalizeTimelineValue(Number(value));
    timelineValue = target;
    void onSeekAbsolute(target);
    scrubbing = false;
  }

  let hover = $state<number | null>(null);
  const marker = $derived.by(() => {
    if (!visible || hover === null) return;
    const time = hover * duration;
    return segments.find(({ start, end }) => start <= time && time < end);
  });

  function inspectTimeline(event: PointerEvent & { currentTarget: HTMLDivElement }): void {
    if (event.pointerType !== 'mouse' || !segments.length) {
      hover = null;
      return;
    }
    const { left, width } = event.currentTarget.getBoundingClientRect();
    hover = width > 0 ? (event.clientX - left) / width : null;
  }

  function markerLabel(segment: EpisodeSegment): string {
    return `${segment.kind === 'opening' ? 'Opening' : 'Ending'} ${formatPlaybackTime(segment.start)}–${formatPlaybackTime(segment.end)}`;
  }
</script>

<div class="grid grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-3 text-xs text-white/70">
  <span>{formatPlaybackTime(displayedTime)}</span>
  <div
    class="relative"
    role="presentation"
    data-remote-seek
    onfocusin={() => (focused = !isTelevision())}
    onfocusout={() => (focused = false)}
    onpointermove={inspectTimeline}
    onpointerleave={() => hover = null}
    onpointercancel={() => hover = null}
  >
    <Slider
      type="single"
      value={timelineValue}
      bufferedRanges={shownRanges.current}
      thumbPositioning="exact"
      max={100}
      step={TIMELINE_STEP}
      disabled={transportLocked}
      aria-label={`${playbackLabel} position`}
      class="{bufferMoves ? '' : '[&_[data-slot=slider-buffer]]:transition-none'} h-5 pointer-coarse:h-8 [&_[data-slot=slider-track]]:bg-white/20 [&_[data-slot=slider-buffer]]:bg-white/38 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:z-10 [&_[data-slot=slider-thumb]]:bg-white"
      onValueChange={(value) => previewSeek(Number(value))}
      onValueCommit={(value) => commitSeek(Number(value))}
    >
      {#snippet trackOverlay()}
        {#if duration > 0}
          {#each segments as segment (segment.kind)}
            <span
              class="pointer-events-none absolute inset-y-0 {segment.kind === 'opening' ? 'bg-sky-400/40' : 'bg-amber-300/40'}"
              style:left={`${segment.start / duration * 100}%`}
              style:width={`${(segment.end - segment.start) / duration * 100}%`}
              role="img"
              aria-label={markerLabel(segment)}
              data-segment={segment.kind}
            ></span>
          {/each}
        {/if}
      {/snippet}
    </Slider>
    {#if marker && hover !== null}
      <span
        role="tooltip"
        class="pointer-events-none absolute bottom-full z-20 mb-2 rounded-lg bg-black/85 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-md tabular-nums"
        style:left={`${hover * 100}%`}
        style:transform={`translateX(-${hover * 100}%)`}
      >{markerLabel(marker)}</span>
    {/if}
  </div>
  <span class="text-right">{formatPlaybackTime(duration)}</span>
</div>
