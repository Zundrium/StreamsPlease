import { untrack } from 'svelte';
import type { AppSession } from '$lib/app/session.svelte';
import type { AppView } from '$lib/app/navigation';
import { Generation } from '$lib/async/generation';
import { titlePage } from '$lib/catalog/normalize';
import { episodePlaybackKey, planNextEpisode } from '$lib/player/episodes/next-episode';
import { nextEpisodeAvailable } from '$lib/player/episodes/segments';
import type { EpisodePlaybackRequest as Episode } from '$lib/player/types';
import { localTimezone } from '$lib/shared/time';
import { isTorrentLink } from '$lib/torrent/media';
import { catalogPage, catalogPageId } from '$lib/torrent/providers';

type Services = Pick<AppSession, 'sharing' | 'engine' | 'trailers' | 'progress' | 'view' | 'navigate' |
  'room' | 'together' | 'catalog' | 'library' | 'ratings' | 'preferences' | 'releases' | 'layout' | 'openSlug'>;

export class EpisodeSession {
  startPaused = false;
  private readonly app: Services;
  readonly requests = new Generation();
  private origin: AppView = 'schedule';
  private openingTime = 0;
  private dismissed = $state('');
  playing = $state<Episode | null>(null);
  opening = $state<Episode | null>(null);
  next = $state<Episode | null>(null);
  fromLibrary = $state(false);
  starting = $state(false);
  readonly shown = $derived(this.opening ?? this.playing);
  readonly retryEpisode = $derived.by(() => this.app.sharing.solo ? this.shown : null);
  readonly upNext = $derived.by(() => this.app.sharing.queued ?? this.next);
  readonly promptVisible = $derived.by(() => {
    const { room, view, engine, trailers, ratings, progress } = this.app;
    if (room.role === 'guest' || view !== 'player' || engine.phase !== 'ready' || trailers.state) return false;
    if (!engine.current || !this.playing || !this.upNext || ratings.dialog) return false;
    if (this.dismissed === episodePlaybackKey(this.playing)) return false;
    const { time, duration } = engine.playback;
    return nextEpisodeAvailable(time, duration, progress.markers.ending, progress.markers.pending);
  });

  constructor(app: Services) {
    this.app = app;
    $effect(() => {
      const { ended, controlled, queued } = app.sharing;
      if (!ended || controlled || app.trailers.state || app.ratings.dialog || !queued) return;
      untrack(() => app.together.queue.play());
    });
  }

  request = async (episode: Episode) => {
    const placement = this.app.together.queue.placement(episode);
    if (placement === 'current') await this.app.navigate('player');
    else if (placement === 'play') await this.playNow(episode);
    else this.app.together.queue.add(episode);
  };

  playNow = async (episode: Episode) => {
    const { room, together, progress } = this.app;
    if (room.role === 'guest') {
      together.queue.add(episode);
      return;
    }
    if (together.series.missing(episode).length) return void together.playSynced(episode);
    progress.flush();
    if (room.role === 'host' && !room.idleHost) {
      if (!room.load(episode, together.series.resume(episode))) together.panel = 'room';
    } else await this.startOwn(episode, progress.savedTime(episode));
  };

  async startOwn(episode: Episode, startAt: number, paused = false) {
    await this.start(episode, startAt, paused);
    this.app.together.syncCurrentEpisode();
  }

  async start(episode: Episode, startAt: number, paused = false) {
    const generation = this.requests.next();
    const origin = this.app.view === 'player' ? this.origin : this.app.view;
    this.next = null;
    this.fromLibrary = false;
    this.dismissed = '';
    await this.app.navigate('player');
    if (this.app.view !== 'player' || !this.requests.isCurrent(generation)) return;
    this.begin(episode, startAt, origin, paused);
    const started = await this.app.engine.start(episode, startAt);
    if (!started || !this.requests.isCurrent(generation)) return;
    this.opening = null;
    this.playing = episode;
    void this.prepareNext(episode, generation);
  }

  private begin(episode: Episode, startAt: number, origin: AppView, paused: boolean) {
    this.startPaused = paused;
    this.origin = origin;
    if (this.playing && episodePlaybackKey(this.playing) !== episodePlaybackKey(episode)) this.app.progress.offerRating();
    this.clear();
    this.opening = episode;
    this.openingTime = startAt;
  }

  clear() {
    this.playing = null;
    this.app.progress.reset();
  }

  stop = async () => {
    const { progress, engine } = this.app;
    progress.flush();
    progress.offerRating();
    this.opening = null;
    if (!engine.current) engine.phase = 'idle';
    const generation = this.requests.next();
    await engine.torrents.stop();
    if (this.requests.isCurrent(generation)) engine.phase = 'idle';
  };

  tryAnotherRelease = () => {
    const episode = this.retryEpisode;
    if (!episode?.alternates?.length) return;
    const [next, ...alternates] = episode.alternates;
    void this.playNow({ ...episode, releaseTitle: undefined, seeders: undefined, ...next, alternates });
  };

  retry = async () => {
    const { engine, trailers, sharing } = this.app;
    if (trailers.state || engine.owner !== 'episode') return;
    if (engine.current) await engine.retry(engine.current);
    else if (sharing.solo && this.opening) await this.startOwn(this.opening, this.openingTime);
    else if (this.retryEpisode) await this.playNow(this.retryEpisode);
  };

  dismiss = () => {
    if (this.playing) this.dismissed = episodePlaybackKey(this.playing);
  };

  playNext = async () => {
    const queued = this.app.sharing.queued;
    if (queued) {
      this.app.together.queue.play(queued.id);
      return;
    }
    if (!this.next || this.starting) return;
    this.starting = true;
    try {
      await this.playNow(this.next);
    } finally {
      this.starting = false;
    }
  };

  refreshNext() {
    if (!this.playing) return;
    this.next = null;
    void this.prepareNext(this.playing, this.requests.next());
  }

  private async prepareNext(episode: Episode, generation: number) {
    if (isTorrentLink(episode)) return;
    const key = episodePlaybackKey(episode);
    const isCurrent = () => this.requests.isCurrent(generation) && this.playing !== null &&
      episodePlaybackKey(this.playing) === key;
    const { preferences, library, releases, progress } = this.app;
    if (!preferences.enabled.length) return this.loadDetails(episode, isCurrent);
    const plan = await planNextEpisode(episode, {
      timezone: localTimezone(), preferredQuality: preferences.quality, libraryEntries: () => library.entries,
      loadShow: releases.loadShow, isCurrent, onSeries: details => (progress.details = details)
    });
    if (!plan) return;
    this.fromLibrary = plan.fromLibrary;
    this.next = plan.episode;
  }

  private async loadDetails(episode: Episode, isCurrent: () => boolean) {
    const { progress, ratings, catalog } = this.app;
    if (!episode.anilistId || progress.entry?.episodeCount || !ratings.prompt) return;
    const media = await catalog.loadMedia(episode.anilistId).catch(() => undefined);
    if (!media || !isCurrent()) return;
    progress.details = {
      slug: episode.slug, title: episode.title, metadata_id: media.id, mal_id: media.idMal,
      episode_count: media.episodes, status: media.status
    };
  }

  returnToDetails = () => {
    if (!this.playing) return;
    if (isTorrentLink(this.playing)) return void this.app.navigate('library');
    const useCatalogId = !this.app.preferences.archive || this.origin === 'schedule';
    this.app.openSlug = this.app.progress.entry?.slug ?? (useCatalogId && this.playing.anilistId
      ? catalogPage(this.playing.anilistId) : this.playing.slug);
    this.app.view = this.detailsView();
    this.app.layout.syncAfter(120);
  };

  private detailsView(): AppView {
    if (this.app.progress.entry) return 'library';
    if (this.playing && titlePage(this.playing.slug)) return this.origin === 'titles' ? 'titles' : 'search';
    if (this.origin === 'schedule' && this.playing?.anilistId) return 'schedule';
    if (!this.app.preferences.archive || (this.playing && catalogPageId(this.playing.slug))) return 'search';
    return this.origin === 'search' ? 'search' : 'schedule';
  }
}
