import { untrack } from 'svelte';
import type { AppSession } from '$lib/app/session.svelte';
import type { AppView } from '$lib/app/navigation';
import { Generation } from '$lib/async/generation';
import { titlePage } from '$lib/catalog/normalize';
import { episodePlaybackKey, planNextEpisode } from '$lib/player/episodes/next-episode';
import { anotherRelease, lowerRelease, standardRelease, withRelease } from '$lib/player/episodes/playback-request';
import { hdrFormat } from '$lib/player/hdr';
import { nextEpisodeAvailable } from '$lib/player/episodes/segments';
import type { EpisodePlaybackRequest as Episode } from '$lib/player/types';
import { localTimezone } from '$lib/shared/time';
import { isTorrentLink, linkMedia, releaseName } from '$lib/torrent/media';
import type { TorrentLink } from '$lib/torrent/types';
import { catalogPage, catalogPageId } from '$lib/torrent/providers';

type Services = Pick<AppSession, 'sharing' | 'engine' | 'trailers' | 'progress' | 'view' | 'navigate' |
  'room' | 'together' | 'library' | 'ratings' | 'preferences' | 'releases' | 'layout' | 'openSlug'>;

export class EpisodeSession {
  startPaused = false;
  private readonly app: Services;
  readonly requests = new Generation();
  private origin: AppView = 'schedule';
  private openingTime = 0;
  releaseStartedAt = $state(0);
  switching = $state(false);
  private dismissed = $state('');
  playing = $state<Episode | null>(null);
  opening = $state<Episode | null>(null);
  next = $state<Episode | null>(null);
  fromLibrary = $state(false);
  starting = $state(false);
  readonly shown = $derived(this.opening ?? this.playing);
  readonly retryEpisode = $derived.by(() => {
    const { sharing, room } = this.app;
    if (sharing.solo) return this.shown;
    if (!sharing.host || room.roomState?.stage !== 'preparing') return null;
    return room.roomState.media?.magnet === this.shown?.magnet ? this.shown : null;
  });
  readonly loadingSolo = $derived.by(() => {
    const { phase, frameShown } = this.app.engine;
    return this.app.sharing.solo && !!this.shown && (phase === 'connecting' || (phase === 'buffering' && !frameShown));
  });
  readonly alternate = $derived(this.retryEpisode && anotherRelease(this.retryEpisode));
  readonly lower = $derived(this.retryEpisode && lowerRelease(this.retryEpisode));
  readonly standard = $derived.by(() =>
    this.retryEpisode ? standardRelease(this.retryEpisode, this.app.preferences.quality) : undefined
  );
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

  async startOwn(episode: Episode, startAt: number, paused = false, selection: 'initial' | 'manual' = 'initial') {
    await this.start(episode, startAt, paused, selection);
    this.app.together.syncCurrentEpisode();
  }

  async start(episode: Episode, startAt: number, paused = false, selection: 'initial' | 'manual' = 'initial') {
    const origin = this.app.view === 'player' ? this.origin : this.app.view;
    const generation = this.newRequest(selection === 'manual');
    await this.app.navigate('player');
    if (!this.requests.isCurrent(generation)) return;
    if (selection === 'initial' && episode.hdr && this.app.sharing.solo) episode = await this.checkDisplay(episode);
    if (!this.requests.isCurrent(generation)) return;
    this.switching = false;
    if (this.app.view !== 'player') return;
    this.begin(episode, startAt, origin, paused);
    const started = await this.app.engine.start(episode, startAt);
    if (started && this.requests.isCurrent(generation)) this.started(episode, generation);
  }

  private started(episode: Episode, generation: number) {
    this.opening = null;
    this.playing = episode;
    void this.prepareNext(episode, generation);
  }

  private async checkDisplay(episode: Episode) {
    const { preferences } = this.app;
    const backup = standardRelease(episode, preferences.quality);
    if (!backup) return episode;
    const format = hdrFormat(releaseName(episode));
    if (episode.seeders === 0 || !format) return backup;
    return (await preferences.hdrFormats()).includes(format) ? episode : backup;
  }

  private newRequest(manual: boolean) {
    this.switching = manual;
    this.next = null;
    this.fromLibrary = false;
    this.dismissed = '';
    return this.requests.next();
  }

  dispose() {
    this.requests.next();
  }

  private begin(episode: Episode, startAt: number, origin: AppView, paused: boolean) {
    this.startPaused = paused;
    this.origin = origin;
    if (!this.shown || episodePlaybackKey(this.shown) !== episodePlaybackKey(episode)) this.app.progress.restart();
    if (this.playing && episodePlaybackKey(this.playing) !== episodePlaybackKey(episode)) this.app.progress.offerRating();
    this.clear();
    this.opening = episode;
    this.openingTime = startAt;
    this.releaseStartedAt = Date.now();
  }

  clear() {
    this.playing = null;
    this.app.progress.reset();
  }

  stop = async () => {
    this.switching = false;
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
    if (this.alternate) this.changeRelease(this.alternate);
  };

  switchToLower = () => {
    if (this.lower) this.changeRelease(this.lower);
  };

  switchToStandard = () => {
    if (this.standard) this.changeRelease(this.standard);
  };

  tryLink = (link: TorrentLink) => {
    const episode = this.retryEpisode;
    if (!episode) return;
    const source = { magnet: link.magnet, quality: '', releaseTitle: link.title };
    const next = isTorrentLink(episode) ? linkMedia(link) : withRelease(episode, source, []);
    this.changeRelease(next);
  };

  private changeRelease(episode: Episode) {
    const { engine, view, trailers, sharing, room } = this.app;
    if (this.switching || !this.retryEpisode || view !== 'player' || trailers.state || engine.owner !== 'episode') return;
    if (sharing.host) return void room.load(episode, this.openingTime);
    if (!this.loadingSolo && engine.phase !== 'buffering' && engine.phase !== 'error') return;
    const time = engine.frameShown ? engine.time : this.openingTime;
    const paused = engine.frameShown ? engine.playback.paused : this.startPaused;
    void this.startOwn(episode, time, paused, 'manual');
  }

  retry = async () => {
    const { engine, trailers, sharing } = this.app;
    if (this.switching || trailers.state || engine.owner !== 'episode') return;
    if (engine.current) await engine.retry(engine.current);
    else if (sharing.solo && this.opening) await this.startOwn(this.opening, this.openingTime, this.startPaused, 'manual');
    else if (sharing.host && this.retryEpisode) this.app.room.load(this.retryEpisode, this.openingTime);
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
      loadShow: releases.loadShow, isCurrent, onSeries: details => progress.loaded(episode, details)
    });
    if (!plan) return;
    this.fromLibrary = plan.fromLibrary;
    this.next = plan.episode;
  }

  private async loadDetails(episode: Episode, isCurrent: () => boolean) {
    const { progress, releases } = this.app;
    if (progress.entry?.episodeCount) return;
    const details = await releases.loadShow(episode.slug, localTimezone(), episode.anilistId).catch(() => undefined);
    if (details && isCurrent()) progress.loaded(episode, details);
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
