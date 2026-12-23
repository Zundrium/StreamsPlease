import { callBackend } from '$lib/backend';
import {
  chapterSegments, mergeEpisodeSegments, segmentRequest,
  type EpisodeChapter, type SegmentEpisode
} from '$lib/player/episode-segments';
import { loadSettings, SETTINGS_SAVED } from '$lib/settings';
import type { EpisodeSegment } from '$lib/types';

export function createEpisodeMarkers(source: {
  episode: () => SegmentEpisode | null;
  chapters: () => EpisodeChapter[];
  duration: () => number;
}) {
  let enabled = $state(loadSettings().useAniSkip);
  const episode = $derived(source.episode());
  const duration = $derived(source.duration());
  const embedded = $derived(episode ? chapterSegments(source.chapters(), duration) : []);
  const request = $derived(episode && segmentRequest(enabled, episode, duration, embedded));
  let response = $state.raw<{ request: NonNullable<typeof request>; segments: EpisodeSegment[] }>();
  const pending = $derived(Boolean(request && response?.request !== request));
  const segments = $derived(request && response?.request === request
    ? mergeEpisodeSegments(embedded, response.segments, duration)
    : embedded);
  const ending = $derived(segments.find((segment) => segment.kind === 'ending'));

  $effect(() => {
    const refresh = () => { enabled = loadSettings().useAniSkip; };
    window.addEventListener(SETTINGS_SAVED, refresh);
    return () => window.removeEventListener(SETTINGS_SAVED, refresh);
  });

  $effect(() => {
    const lookup = request;
    if (!lookup) {
      response = undefined;
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const result = await callBackend('episode_segments', lookup).catch(() => []);
      if (!cancelled) response = { request: lookup, segments: result };
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  });

  return {
    get segments() { return segments; },
    get ending() { return ending; },
    get pending() { return pending; }
  };
}
