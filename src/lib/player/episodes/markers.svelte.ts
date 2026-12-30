import { callBackend } from '$lib/backend/invoke';
import {
  chapterSegments, mergeEpisodeSegments, segmentRequest,
  type EpisodeChapter, type SegmentEpisode
} from '$lib/player/episodes/segments';
import { loadSettings, SETTINGS_SAVED } from '$lib/settings/preferences';
import type { EpisodeSegment } from '$lib/player/types';

type Lookup = NonNullable<ReturnType<typeof segmentRequest>>;
type MarkerSource = {
  episode: () => SegmentEpisode | null;
  chapters: () => EpisodeChapter[];
  duration: () => number;
};

export class EpisodeMarkers {
  private readonly source: MarkerSource;
  private enabled = $state(loadSettings().useAniSkip);
  private readonly episode = $derived.by(() => this.source.episode());
  private readonly duration = $derived.by(() => this.source.duration());
  private readonly embedded = $derived.by(() => this.episode ? chapterSegments(this.source.chapters(), this.duration) : []);
  private readonly request = $derived(this.episode && segmentRequest(this.enabled, this.episode, this.duration, this.embedded));
  private response = $state.raw<{ request: Lookup; segments: EpisodeSegment[] }>();
  readonly pending = $derived(Boolean(this.request && this.response?.request !== this.request));
  readonly segments = $derived(this.request && this.response?.request === this.request
    ? mergeEpisodeSegments(this.embedded, this.response.segments, this.duration)
    : this.embedded);
  readonly ending = $derived(this.segments.find(segment => segment.kind === 'ending'));

  constructor(source: MarkerSource) {
    this.source = source;
    $effect(() => {
      const refresh = () => { this.enabled = loadSettings().useAniSkip; };
      window.addEventListener(SETTINGS_SAVED, refresh);
      return () => window.removeEventListener(SETTINGS_SAVED, refresh);
    });
    $effect(() => this.lookup(this.request));
  }

  private lookup(request: Lookup | null | undefined) {
    if (!request) {
      this.response = undefined;
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const segments = await callBackend('episode_segments', request).catch(() => []);
      if (!cancelled) this.response = { request, segments };
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }
}
