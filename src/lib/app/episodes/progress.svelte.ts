import { untrack } from 'svelte';
import type { AppSession } from '$lib/app/session.svelte';
import type { MarkSeriesWatched } from '$lib/catalog/contracts';
import type { ScheduleShow, ShowDetails } from '$lib/catalog/types';
import { RESUME_MIN_SECONDS, WATCHED_PROGRESS_RATIO, resumePosition, savedEpisode } from '$lib/library/resume';
import { matchLibrarySeries } from '$lib/library/identity';
import { EpisodeMarkers } from '$lib/player/episodes/markers.svelte';
import { episodePlaybackKey } from '$lib/player/episodes/next-episode';
import type { EpisodeIdentity, EpisodePlaybackRequest } from '$lib/player/types';
import {
  atPlaybackEnd, completedRatingSeries, playbackRatingSeries, type WatchedPlayback
} from '$lib/ratings/completion';
import { isTorrentLink } from '$lib/torrent/media';

type Services = Pick<AppSession, 'engine' | 'episodes' | 'trailers' | 'ratings' | 'library' | 'sharing' |
  'together' | 'profile' | 'playerVisible'>;
const RESUME_SAVE_INTERVAL_SECONDS = 10;

function listing({ title, slug, imageUrl, airingTime, anilistId }: EpisodePlaybackRequest): ScheduleShow {
  return { title, page: slug, image_url: imageUrl, time: airingTime ?? '', anilist_id: anilistId };
}

export class PlaybackProgress {
  private readonly app: Services;
  private lastSave = { key: '', time: 0, paused: false };
  private autoMarked = '';
  private tracked = '';
  private awaitingEpisodes = false;
  private completion = $state.raw<WatchedPlayback>();
  details = $state.raw<ShowDetails>();
  readonly markers = new EpisodeMarkers({
    episode: () => this.app.engine.live && !this.app.trailers.state ? this.app.episodes.playing : null,
    chapters: () => this.app.engine.chapters,
    duration: () => this.app.engine.playback.duration
  });
  private readonly second = $derived.by(() => Math.ceil(this.app.engine.time));
  private readonly nearEnd = $derived.by(() => {
    const { time, duration } = this.app.engine.playback;
    return duration > 0 && time / duration >= WATCHED_PROGRESS_RATIO;
  });
  private readonly ended = $derived.by(() => {
    const { time, duration, paused } = this.app.engine.playback;
    return atPlaybackEnd(time, duration, this.markers.ending, paused);
  });
  readonly entry = $derived.by(() => {
    const { playing } = this.app.episodes;
    if (!playing) return;
    const { entry } = matchLibrarySeries(this.app.library.entries, playing.anilistId, playing.slug);
    return entry?.following ? entry : undefined;
  });
  readonly watched = $derived.by(() => {
    const { playing } = this.app.episodes;
    return Boolean(playing && this.entry?.watchedEpisodes.includes(savedEpisode(this.entry, playing.episode)));
  });

  constructor(app: Services) {
    this.app = app;
    $effect(() => this.autoMark());
    $effect(() => this.checkRating());
    $effect(() => {
      const { playing } = app.episodes;
      const { phase, playback } = app.engine;
      const { duration, paused } = playback;
      if (!playing || phase !== 'ready' || this.second <= 0) return;
      untrack(() => this.record(playing, app.engine.time, duration, paused));
    });
  }

  reset() {
    this.completion = undefined;
    this.details = undefined;
    this.autoMarked = '';
    this.awaitingEpisodes = false;
  }

  restart() {
    this.tracked = '';
  }

  loaded(episode: EpisodePlaybackRequest, details: ShowDetails) {
    this.details = details;
    this.app.library.syncShow(details, listing(episode), episode.day);
    if (this.awaitingEpisodes && this.watched) this.finish(episode);
  }

  private track(episode: EpisodePlaybackRequest, time: number) {
    const key = episodePlaybackKey(episode);
    if (this.tracked === key || isTorrentLink(episode) || (!this.entry && time < RESUME_MIN_SECONDS)) return;
    this.tracked = key;
    if (!this.entry) this.app.library.followShared(episode);
    if (this.details) this.app.library.syncShow(this.details, listing(episode), episode.day);
  }

  private finish(episode: EpisodePlaybackRequest) {
    const alreadyWatched = this.watched;
    const completed = this.app.library.finishEpisode(episode, episode.episode);
    if (!alreadyWatched || completed) this.completion = { completed, shared: !this.app.sharing.solo };
    this.awaitingEpisodes = !this.details;
  }

  private edited(slug: string) {
    if (this.entry?.slug !== slug) return;
    this.completion = undefined;
    this.awaitingEpisodes = false;
  }

  private autoMark() {
    const { episodes, engine, trailers } = this.app;
    const episode = episodes.playing;
    if (!episode || engine.phase !== 'ready' || trailers.state || !this.nearEnd) return;
    const key = episodePlaybackKey(episode);
    if (this.autoMarked === key) return;
    this.autoMarked = key;
    untrack(() => {
      this.track(episode, engine.playback.time);
      this.finish(episode);
    });
  }

  private checkRating() {
    if (!this.completion || this.app.trailers.state || !this.app.ratings.ready) return;
    if ((this.app.playerVisible || this.markers.ending || this.markers.pending) && !this.ended) return;
    this.offerRating();
  }

  offerRating() {
    const { playing } = this.app.episodes;
    if (!playing || !this.completion) return;
    const series = playbackRatingSeries(playing, this.completion, this.entry, this.details);
    if (!series) return;
    this.completion = undefined;
    this.app.ratings.offer(series);
  }

  toggleWatched = (slug: string, episode: string) => {
    this.edited(slug);
    this.app.ratings.offer(completedRatingSeries(this.app.library.toggleEpisodeWatched(slug, episode)));
  };

  markSeries: MarkSeriesWatched = (details, show, day) => {
    const completed = this.app.library.markSeriesWatched(details, show, day);
    if (!completed) return;
    this.edited(completed.slug);
    this.app.ratings.offer(completedRatingSeries(completed), { recommendations: false });
  };

  setCount = (slug: string, count: number) => {
    this.edited(slug);
    this.app.ratings.offer(completedRatingSeries(this.app.library.setEpisodeProgress(slug, count)));
  };

  setWatched = (watched: boolean) => {
    const { playing } = this.app.episodes;
    if (!playing || !this.entry || watched === this.watched) return;
    this.edited(this.entry.slug);
    const completed = this.app.library.setEpisodeWatched(playing, playing.episode, watched);
    this.app.ratings.offer(completedRatingSeries(completed));
  };

  private record(episode: EpisodePlaybackRequest, time: number, duration: number, paused: boolean) {
    const key = episodePlaybackKey(episode);
    const interval = paused ? 1 : RESUME_SAVE_INTERVAL_SECONDS;
    if (key === this.lastSave.key && paused === this.lastSave.paused && Math.abs(time - this.lastSave.time) < interval) return;
    this.lastSave = { key, time, paused };
    this.app.together.series.record(episode, time, duration);
    this.track(episode, time);
    this.app.library.setResumePoint(episode, episode.episode, time, duration);
    if (paused) void this.app.profile.sync.sync(false);
  }

  flush() {
    const { playing } = this.app.episodes;
    const { time, phase, playback } = this.app.engine;
    if (!playing || phase !== 'ready' || time <= 0) return;
    if (this.lastSave.key === episodePlaybackKey(playing) && Math.abs(time - this.lastSave.time) < 1) return;
    this.lastSave = { key: '', time: 0, paused: false };
    this.record(playing, time, playback.duration, playback.paused);
  }

  savedTime = (episode: EpisodeIdentity) => {
    const entries = this.app.library.entries;
    return resumePosition(matchLibrarySeries(entries, episode.anilistId, episode.slug).entry, episode.episode);
  };
}
