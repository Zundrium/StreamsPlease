import { untrack } from 'svelte';
import type { AppSession } from '$lib/app/session.svelte';
import type { AppView } from '$lib/app/navigation';
import { Generation } from '$lib/async/generation';
import { titlePage } from '$lib/catalog/normalize';
import { episodePlaybackKey, planNextEpisode } from '$lib/player/episodes/next-episode';
import { anotherRelease, standardRelease, withRelease } from '$lib/player/episodes/playback-request';
import { hdrFormat } from '$lib/player/hdr';
import { HdrStartup } from '$lib/player/streaming/hdr-startup';
import { nextEpisodeAvailable } from '$lib/player/episodes/segments';
import type { EpisodePlaybackRequest as Episode } from '$lib/player/types';
import { localTimezone } from '$lib/shared/time';
import { isTorrentLink, linkMedia, releaseName } from '$lib/torrent/media';
import type { TorrentLink } from '$lib/torrent/types';
import { catalogPage, catalogPageId } from '$lib/torrent/providers';

type Services = Pick<AppSession, 'sharing' | 'engine' | 'trailers' | 'progress' | 'view' | 'navigate' |
  'room' | 'together' | 'catalog' | 'library' | 'ratings' | 'preferences' | 'releases' | 'layout' | 'openSlug'>;

export class EpisodeSession {
  startPaused = false;
  private readonly app: Services;
  readonly requests = new Generation();
  private origin: AppView = 'schedule';
  private openingTime = 0;
  releaseStartedAt = $state(0);
  standardAt = $state(0);
  switching = $state(false);
  private startup = $state.raw<HdrStartup>();
  private dismissed = $state('');
  playing = $state<Episode | null>(null);
  opening = $state<Episode | null>(null);
  next = $state<Episode | null>(null);
  fromLibrary = $state(false);
  starting = $state(false);
  readonly shown = $derived(this.opening ?? this.playing);
  readonly tryingHdr = $derived.by(() => !!this.startup && this.app.sharing.solo);
  readonly retryEpisode = $derived.by(() => this.app.sharing.solo ? this.shown : null);
  readonly loadingSolo = $derived.by(() => {
    const { phase, frameShown } = this.app.engine;
    return !!this.retryEpisode && (phase === 'connecting' || (phase === 'buffering' && !frameShown));
  });
  readonly alternate = $derived(this.retryEpisode && anotherRelease(this.retryEpisode));
  readonly standard = $derived(this.tryingHdr ? this.startup?.backup : undefined);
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
    $effect(() => this.watchHdr());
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
    const origin = this.app.view === 'player' ? this.origin : this.app.view;
    const generation = this.newRequest();
    await this.app.navigate('player');
    if (episode.hdr && this.app.sharing.solo && this.requests.isCurrent(generation)) episode = await this.checkDisplay(episode);
    if (this.requests.isCurrent(generation)) this.switching = false;
    if (this.app.view !== 'player' || !this.requests.isCurrent(generation)) return;
    this.begin(episode, startAt, origin, paused);
    const started = await this.app.engine.start(episode, startAt);
    if (!started || !this.requests.isCurrent(generation)) return;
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

  private newRequest() {
    this.switching = !!this.loadingSolo;
    this.startup = undefined;
    this.next = null;
    this.fromLibrary = false;
    this.dismissed = '';
    return this.requests.next();
  }

  dispose() {
    this.requests.next();
    this.startup = undefined;
  }

  private begin(episode: Episode, startAt: number, origin: AppView, paused: boolean) {
    this.startPaused = paused;
    this.origin = origin;
    if (this.playing && episodePlaybackKey(this.playing) !== episodePlaybackKey(episode)) this.app.progress.offerRating();
    this.clear();
    this.opening = episode;
    this.openingTime = startAt;
    this.releaseStartedAt = Date.now();
    const backup = standardRelease(episode, this.app.preferences.quality);
    if (backup) this.startup = new HdrStartup(backup);
  }

  private watchHdr() {
    const startup = this.startup;
    if (!startup) return;
    const { engine, trailers, view, room } = this.app;
    if (engine.phase === 'ready' || (engine.phase !== 'connecting' && engine.frameShown)) {
      this.startup = undefined;
      return;
    }
    if (view !== 'player' || trailers.state || room.role === 'guest' || engine.runtime?.mpvAvailable === false) return;
    const wait = this.app.preferences.preferHdr ? startup.remaining(engine.phase, engine.stats) : 0;
    this.standardAt = Date.now() + wait;
    const timer = setTimeout(() => this.useStandard(startup), wait);
    return () => clearTimeout(timer);
  }

  switchToStandard = () => {
    if (this.startup && this.tryingHdr) this.useStandard(this.startup, true);
  };

  private useStandard(startup: HdrStartup, manual = false) {
    const { engine, room, sharing, trailers, view, together } = this.app;
    if (this.startup !== startup || view !== 'player' || trailers.state || engine.owner !== 'episode') return;
    if (engine.phase === 'ready' || (engine.phase !== 'connecting' && engine.frameShown)) return;
    this.startup = undefined;
    if (sharing.host && room.roomState?.media?.magnet === this.shown?.magnet) {
      if (!room.load(startup.backup, this.openingTime)) return;
    } else if (sharing.solo) void this.startOwn(startup.backup, this.openingTime, this.startPaused);
    else return;
    if (!manual) together.social.notify('Switching to the best standard release.');
  }

  clear() {
    this.playing = null;
    this.app.progress.reset();
  }

  stop = async () => {
    this.startup = undefined;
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

  tryLink = (link: TorrentLink) => {
    const episode = this.retryEpisode;
    if (!episode) return;
    const source = { magnet: link.magnet, quality: '', releaseTitle: link.title };
    const next = isTorrentLink(episode) ? linkMedia(link) : withRelease(episode, source, []);
    this.changeRelease(next);
  };

  private changeRelease(episode: Episode) {
    const { engine, view, trailers } = this.app;
    if (this.switching || !this.retryEpisode || view !== 'player' || trailers.state || engine.owner !== 'episode') return;
    if (!this.loadingSolo && engine.phase !== 'buffering' && engine.phase !== 'error') return;
    const time = engine.frameShown ? engine.time : this.openingTime;
    const paused = engine.frameShown ? engine.playback.paused : this.startPaused;
    void this.startOwn(episode, time, paused);
  }

  retry = async () => {
    const { engine, trailers, sharing } = this.app;
    if (trailers.state || engine.owner !== 'episode') return;
    if (engine.current) await engine.retry(engine.current);
    else if (sharing.solo && this.opening) await this.startOwn(this.opening, this.openingTime, this.startPaused);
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
