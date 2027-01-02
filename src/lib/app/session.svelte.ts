import { untrack } from 'svelte';
import { Generation } from '$lib/async/generation';
import { callBackend, isAndroid } from '$lib/backend/invoke';
import { createCatalogClient } from '$lib/catalog/client';
import type { SourceSetup } from '$lib/catalog/contracts';
import type { CatalogMedia } from '$lib/catalog/types';
import { matchLibrarySeries } from '$lib/library/identity';
import { nextUnwatchedEpisode } from '$lib/library/selectors';
import { LibraryProfiles } from '$lib/library/profiles.svelte';
import { LibraryStore } from '$lib/library/store.svelte';
import type { LibraryBackupEntry } from '$lib/library/types';
import { RatingsStore, setRatings } from '$lib/ratings/store.svelte';
import type { PlaybackPort } from '$lib/room/playback-plan';
import { RoomSession } from '$lib/room/session.svelte';
import { createRoomChannel } from '$lib/room/transport';
import { localTimezone } from '$lib/shared/time';
import { setTogether } from '$lib/social/context';
import { SocialSession } from '$lib/social/session.svelte';
import { WatchTogether } from '$lib/social/together.svelte';
import { connectProfileSync } from '$lib/sync/connect.svelte';
import { DeviceJoin } from '$lib/sync/device-join.svelte';
import { ProviderPrompt } from '$lib/sync/provider-prompt.svelte';
import { catalogPage, createTorrentProviders } from '$lib/torrent/providers';
import { ProviderConfigStore, setProviderConfig } from '$lib/torrent/provider-config.svelte';
import { UpdateSession } from '$lib/updates/session.svelte';
import { PlaybackProgress } from '$lib/app/episodes/progress.svelte';
import { EpisodeSession } from '$lib/app/episodes/session.svelte';
import type { AppView } from '$lib/app/navigation';
import { EpisodeEngine } from '$lib/app/playback/episode-engine.svelte';
import { PlayerControls } from '$lib/app/playback/player-controls.svelte';
import { RoomPlayback, roomPort } from '$lib/app/playback/room-playback.svelte';
import { TrailerSession } from '$lib/app/playback/trailer-session.svelte';
import { VideoLayout } from '$lib/app/playback/video-layout.svelte';
import { PlaybackPreferences } from '$lib/app/preferences.svelte';
import { Presence } from '$lib/app/presence.svelte';
import { startPolling } from '$lib/async/polling';
import { VpnStore, setVpn } from '$lib/vpn/store.svelte';

const VPN_POLL_MS = 2_000;

export class AppSession {
  view = $state<AppView>('library');
  openSlug = $state('');
  openProviders = $state(false);
  hidden = $state(false);
  private readonly viewRequests = new Generation();
  readonly updates = new UpdateSession();
  readonly catalog = createCatalogClient(undefined, { configuredAt: () => this.providers.config?.updatedAt });
  readonly library = new LibraryStore();
  readonly ratings = new RatingsStore();
  readonly social: SocialSession = new SocialSession({
    call: callBackend, channel: createRoomChannel, alias: () => this.libraryProfiles.alias
  });
  readonly libraryProfiles: LibraryProfiles = new LibraryProfiles({
    library: this.library, social: this.social, onSwitch: () => this.leaveProfile()
  });

  readonly engine: EpisodeEngine = new EpisodeEngine({
    solo: () => this.sharing.solo,
    language: () => this.preferences.language,
    preferHdr: () => this.preferences.preferHdr,
    hdrFormats: () => this.preferences.hdrFormats(),
    margins: () => this.layout.margins(),
    startPaused: () => this.sharing.controlled || this.episodes.startPaused,
    onClear: () => this.episodes.clear(),
    trailerActive: () => this.trailers.openPlayer,
    trailerProperty: event => this.trailers.property(event),
    trailerEvent: event => this.trailers.event(event)
  });
  readonly providers = new ProviderConfigStore(() => {
    this.catalog.clearProviders();
    this.episodes.refreshNext();
  });
  readonly preferences = new PlaybackPreferences(this.engine,
    () => this.providers.providers, () => this.episodes.refreshNext());
  readonly sourceSetup = $derived.by((): SourceSetup | undefined => {
    if (this.providers.loading || this.preferences.enabled.length) return;
    return { kind: this.providers.config ? 'choose' : 'add', open: () => void this.setUpProviders() };
  });
  readonly releases = createTorrentProviders(this.catalog, () => this.preferences.enabled, {
    hdrFormats: this.preferences.hdrFormats,
    library: () => untrack(() => this.library.entries),
    configured: () => this.providers.providers,
    ready: this.providers.ready
  });
  readonly layout: VideoLayout = new VideoLayout(this.engine, {
    playerVisible: () => this.playerVisible,
    trailerVisible: () => this.trailers.openPlayer,
    closeTrailer: () => {
      if (this.trailers.state?.status !== 'closing') void this.trailers.close();
    },
    revealControls: () => this.controls.reveal()
  });
  readonly trailers: TrailerSession = new TrailerSession(this.engine, this.layout, {
    view: () => this.view, pause: () => this.controls.pauseEpisode()
  });

  private readonly port: PlaybackPort = roomPort(this.engine, async (media, position) => {
    this.progress.flush();
    await this.episodes.start(this.room.localRelease(media), position);
  }, () => this.episodes.stop());
  readonly room: RoomSession = new RoomSession({
    port: this.port,
    resumeAt: media => this.together.series.resume(media),
    onLeave: reason => this.deviceJoin.left(reason)
  });
  readonly playerVisible = $derived(this.view === 'player');
  readonly sharing = new RoomPlayback(this.room, this.engine,
    () => this.playerVisible, () => this.playerVisible && !this.trailers.openPlayer && !this.hidden);
  readonly controls = new PlayerControls(this.engine, this.sharing, this.trailers, () => this.playerVisible);
  readonly episodes: EpisodeSession = new EpisodeSession(this);
  readonly progress: PlaybackProgress = new PlaybackProgress(this);
  readonly together: WatchTogether = new WatchTogether({
    room: this.room, social: this.social,
    quality: () => this.preferences.quality,
    loadShow: this.releases.loadShow,
    playbackGeneration: () => this.episodes.requests.current,
    follow: this.library.followShared,
    savedPosition: this.progress.savedTime,
    unwatchedEpisode: series => {
      const entries = this.library.entries;
      const entry = matchLibrarySeries(entries, series.anilistId, series.slug).entry;
      return entry && nextUnwatchedEpisode(entry);
    },
    showPlayer: () => this.navigate('player'),
    currentEpisode: () => this.engine.current && !this.trailers.state ? this.episodes.playing : null,
    occupiedBy: () => this.engine.phase === 'error' || this.sharing.ended
      ? null : this.room.roomState?.media ?? this.episodes.shown,
    play: this.episodes.playNow,
    stop: this.episodes.stop,
    adopt: () => {
      const { playing } = this.episodes;
      if (playing && this.engine.current) this.room.adopt(playing, this.sharing.local, this.engine.playback.speed);
    }
  });
  readonly vpn = new VpnStore(() => void this.reopenEpisode());
  readonly providerPrompt = new ProviderPrompt(this.providers, this.vpn, callBackend);
  readonly profile: ReturnType<typeof connectProfileSync> = connectProfileSync(
    this.libraryProfiles, this.ratings, this.social, this.preferences.apply, friends => this.together.applyFriends(friends), {
      room: () => this.room.inRoom ? this.room.generation : null,
      profile: () => this.libraryProfiles.active,
      onInvite: () => this.together.shareCode(),
      onPause: () => {
        if (this.sharing.solo) void this.controls.pauseEpisode();
      },
      onLinked: device => void this.providerPrompt.ask(device),
      onReport: (device, playback) => this.deviceJoin.reported(device, playback),
      onJoin: (device, invite) => this.deviceJoin.received(device, invite),
      onJoinFailed: (device, failure) => this.deviceJoin.failed(device, failure)
    });
  readonly deviceJoin: DeviceJoin = new DeviceJoin({
    automatic: isAndroid(), handoff: this.profile.handoff, together: this.together,
    player: () => ({ busy: this.presence.busy, visible: !this.hidden })
  });
  readonly presence: Presence = new Presence(this);
  readonly panelOpen = $derived(this.together.panel !== null);
  readonly ratingDialog = $derived(this.panelOpen || this.trailers.state ? null : this.ratings.dialog);
  private readonly providersOffered = $derived.by(() => {
    const { sync } = this.profile;
    const { device, waiting } = this.providerPrompt;
    const linked = sync.link?.devices?.some(({ id }) => id === device?.id);
    const watching = this.presence.busy || this.trailers.state || (this.playerVisible && this.engine.current);
    return Boolean(waiting && linked && !sync.pairingOpen && !watching);
  });
  readonly providerPromptOpen = $derived(this.providersOffered && !this.panelOpen && !this.ratingDialog);

  constructor() {
    this.shareStores();
    $effect(this.providers.connect);
    $effect(this.watchVpn);
    $effect(() => {
      const id = this.social.id;
      untrack(() => this.ratings.connect(id));
    });
    $effect(() => this.handleRoomClosure());
    $effect(() => {
      if (this.providersOffered && this.together.panel === 'devices') untrack(() => this.together.close());
    });
  }

  private shareStores() {
    setRatings(this.ratings);
    setTogether(this.together);
    setProviderConfig(this.providers);
    setVpn(this.vpn);
  }

  private leaveProfile() {
    void this.episodes.stop();
    this.episodes.clear();
    if (this.room.role !== 'solo') void this.leaveRoom();
  }

  private async leaveRoom() {
    const { automatic } = this.room;
    await this.together.leave();
    if (automatic) await this.together.openRoom();
  }

  private async reopenEpisode() {
    if (!this.engine.ownsPlayer) return;
    this.episodes.startPaused = this.engine.playback.paused;
    await this.engine.reopen();
  }

  private readonly watchVpn = () => {
    if (!this.hidden) return startPolling(this.vpn.load, VPN_POLL_MS);
  };

  private handleRoomClosure() {
    if (this.room.closeReason) untrack(() => void this.together.closed());
  }

  navigate = async (view: AppView) => {
    if (view === this.view) return;
    const generation = this.viewRequests.next();
    if (this.trailers.state) await this.trailers.close();
    if (this.viewRequests.isCurrent(generation) && !this.trailers.controller.active) this.view = view;
  };

  openLibrary = () => void this.navigate('library');

  private setUpProviders = async () => {
    this.openProviders = true;
    await this.navigate('account');
    if (this.view !== 'account') this.openProviders = false;
  };

  openRecommendation = async (media: CatalogMedia, provider?: string) => {
    this.releases.rememberMedia(media, provider);
    await this.navigate('search');
    if (this.view === 'search') this.openSlug = catalogPage(media.id);
  };

  importLibrary = (backups: LibraryBackupEntry[]) => this.library.importBackups(backups, {
    timezone: localTimezone(),
    loadSchedule: this.releases.loadSchedule,
    loadShow: this.releases.loadShow
  });

  dispose() {
    this.episodes.dispose();
    this.providerPrompt.dismiss();
    this.controls.dispose();
    this.layout.dispose();
    this.together.dispose();
    this.room.dispose();
    this.deviceJoin.dispose();
    this.engine.dispose();
    this.trailers.controller.dispose();
  }
}
