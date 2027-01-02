import { untrack } from 'svelte';
import { startPolling } from '$lib/async/polling';
import type { AppSession } from '$lib/app/session.svelte';
import { roomMediaFrom } from '$lib/room/protocol';
import { canJoinRoom } from '$lib/sync/handoff.svelte';

type Services = Pick<AppSession, 'sharing' | 'profile' | 'engine' | 'trailers' | 'episodes' | 'social' |
  'deviceJoin' | 'room' | 'together' | 'hidden' | 'view' | 'playerVisible' | 'panelOpen' | 'progress'>;

export class Presence {
  private readonly app: Services;
  private readonly askingFriends = $derived.by(() => Boolean(this.app.social.code) && this.app.social.unasked.length > 0);
  private readonly interval = $derived.by(() => {
    const { social, hidden, panelOpen, playerVisible, sharing } = this.app;
    if (!social.code || !social.friends.length || hidden) return 0;
    if (panelOpen) return social.friends.length <= 8 ? 5_000 : 20_000;
    return playerVisible && sharing.idle ? 20_000 : 0;
  });
  private readonly media = $derived.by(() => {
    const { episodes, room, sharing } = this.app;
    const shares = sharing.solo || (room.active && episodes.playing?.magnet === room.roomState?.media?.magnet);
    return shares && episodes.playing ? roomMediaFrom(episodes.playing) : null;
  });
  private readonly sharedMoment = $derived.by(() => {
    const { paused, time } = this.app.engine.playback;
    return paused ? time : Math.ceil(time);
  });
  readonly busy = $derived.by(() => {
    const { engine, trailers, episodes } = this.app;
    return trailers.openPlayer || (engine.phase !== 'error' && (episodes.opening !== null ||
      (engine.current !== null && !engine.playback.paused)));
  });
  readonly canJoin = $derived.by(() => this.app.sharing.solo && !this.busy);
  readonly offer = $derived.by(() =>
    this.canJoin && (!this.app.playerVisible || !this.app.engine.current) && this.app.view !== 'account'
      ? this.app.profile.handoff.offer : null
  );
  readonly joinOffer = $derived.by(() =>
    this.canJoin && this.app.playerVisible && this.app.engine.current
      ? this.app.profile.handoff.offers.find(canJoinRoom) : undefined
  );
  readonly asking = $derived.by(() =>
    this.app.profile.handoff.asking !== null && this.app.profile.handoff.asking.id === this.offer?.device.id
  );

  constructor(app: Services) {
    this.app = app;
    $effect(() => this.sharePlayback());
    $effect(() => this.publish());
    $effect(() => this.syncRoom());
    $effect(() => this.pollFriends());
    $effect(() => this.refreshFriends());
    $effect(() => {
      if (!this.canJoin) untrack(() => app.deviceJoin.cancel());
    });
    $effect(() => app.deviceJoin.update());
    $effect(() => {
      if (app.playerVisible && !app.hidden) void app.together.openForPlayer();
    });
  }

  private pollFriends() {
    if (!this.askingFriends) return;
    return startPolling(isActive => untrack(() => this.app.together.askWaiting(isActive)), 60_000);
  }

  private refreshFriends() {
    if (!this.interval) return;
    return startPolling(isActive => untrack(() => this.app.social.refresh(isActive)), this.interval);
  }

  private syncRoom() {
    const { room, social, together } = this.app;
    room.roster;
    room.queue;
    room.roomState;
    room.role;
    room.ownDevice;
    room.invite;
    social.friends;
    untrack(() => together.syncRoom());
  }

  private publish() {
    const { playerVisible, hidden, trailers, engine, episodes, social } = this.app;
    const active = playerVisible && !hidden && !trailers.state &&
      engine.phase === 'ready' && !engine.playback.paused && episodes.playing;
    social.publish(social.name, active ? { title: active.title, episode: active.episode } : null);
  }

  private sharePlayback() {
    const { room, engine, profile } = this.app;
    const media = this.media;
    const { paused, duration } = engine.playback;
    this.sharedMoment;
    profile.handoff.profile;
    const shared = room.active ? room.roomState : null;
    const playing = shared ? shared.playing : !paused;
    const speed = shared ? shared.speed : engine.playback.speed;
    const loaded = media && duration > 0 && (engine.phase === 'ready' || engine.phase === 'buffering');
    const position = shared ? Math.min(untrack(() => room.position), duration) : untrack(() => engine.playback.time);
    const roomName = room.inRoom ? room.hostName : undefined;
    const playback = loaded ? { media, playing, position, duration, speed, room: shared !== null, roomName } : null;
    untrack(() => profile.handoff.update(playback));
  }

  continueHere = () => this.continueFrom(this.app.profile.handoff.offer?.device.id);

  continueFrom = async (device?: string) => {
    const { profile, deviceJoin, together, episodes, progress } = this.app;
    const selected = profile.handoff.offers.find(offer => offer.device.id === device);
    if (!selected || !this.canJoin || profile.handoff.asking) return;
    if (together.panel === 'devices') together.close();
    if (canJoinRoom(selected)) return deviceJoin.joinNow(selected.device);
    const offer = profile.handoff.take(device);
    if (!offer) return;
    if (together.series.missing(offer.media).length) return episodes.playNow(offer.media);
    progress.flush();
    await episodes.startOwn(offer.media, offer.position, !offer.playing);
  };
}
