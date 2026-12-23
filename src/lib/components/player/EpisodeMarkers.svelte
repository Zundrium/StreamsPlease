<script lang="ts">
  import { callBackend } from '$lib/backend';
  import {
    chapterSegments, mergeEpisodeSegments, segmentRequest,
    type EpisodeChapter, type SegmentEpisode
  } from '$lib/player/episode-segments';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { loadSettings } from '$lib/settings';
  import type { EpisodeSegment } from '$lib/types';

  let { episode, chapters, duration, displayedTime }: {
    episode: SegmentEpisode;
    chapters: EpisodeChapter[];
    duration: number;
    displayedTime: number;
  } = $props();

  const useAniSkip = loadSettings().useAniSkip === true;
  const runtime = $derived(duration);
  const embedded = $derived(chapterSegments(chapters, runtime));
  let online = $state.raw<EpisodeSegment[]>([]);
  const segments = $derived(mergeEpisodeSegments(embedded, online, runtime));

  $effect(() => {
    const request = segmentRequest(useAniSkip, episode, runtime, embedded);
    online = [];
    if (!request) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void callBackend('episode_segments', request).then((result) => {
        if (!cancelled) online = result;
      }).catch(() => undefined);
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  });
</script>

{#each segments as segment (segment.kind)}
  {@const opening = segment.kind === 'opening'}
  {@const label = opening ? 'Opening' : 'Ending'}
  {@const active = displayedTime >= segment.start && displayedTime < segment.end}
  {@const source = embedded.includes(segment) ? 'Chapter' : 'AniSkip'}
  {@const times = `${formatPlaybackTime(segment.start)}–${formatPlaybackTime(segment.end)}`}
  <span
    class="pointer-events-none absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm ring-1 ring-black/35 {opening ? 'bg-sky-400/85' : 'bg-amber-300/85'}"
    style:left={`${segment.start / runtime * 100}%`}
    style:width={`${(segment.end - segment.start) / runtime * 100}%`}
    role="img"
    aria-label={`${label} ${times} · ${source}`}
    data-segment={segment.kind}
  >
    <span class="absolute bottom-full mb-2 rounded-md bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums {opening ? 'left-0 text-sky-200' : 'right-0 text-amber-200'}">
      {label}{#if active}<span class="ml-1.5 text-white/80">{times}</span>{/if}
    </span>
  </span>
{/each}
