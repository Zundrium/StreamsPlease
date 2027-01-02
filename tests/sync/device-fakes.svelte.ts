import { untrack } from 'svelte';
import type { BackendCall } from '$lib/backend/command-contract';
import { previewInvite } from '$lib/backend/preview/social';
import { roomMediaFrom, type RoomEvent, type RoomMedia } from '$lib/room/protocol';
import { IDLE_PLAYBACK, type LocalPlayback, type PlaybackPort } from '$lib/room/playback-plan';
import { RoomSession } from '$lib/room/session.svelte';
import { friendId } from '$lib/social/codes';
import { SocialSession } from '$lib/social/session.svelte';
import { WatchTogether } from '$lib/social/together.svelte';
import { DeviceHandoff } from '$lib/sync/handoff.svelte';
import { DeviceJoin } from '$lib/sync/device-join.svelte';
import { MAIN_PROFILE } from '$lib/library/profile-types';
import type { DeviceProfile, DeviceReport } from '$lib/sync/types';
import type { Friend } from '$lib/social/types';
import { fakeBackend } from './fake-backend.ts';
import { FakeNetwork, FakeRoomTransport } from './fake-network.ts';

const LOAD_MS = 2_000;
const FRAME_MS = 250;

type DeviceOptions = { friends?: Friend[]; android?: boolean; clockOffset?: number };

// Wires the real sessions like StreamsPleaseApp.svelte, with a player that runs on fake time.
export class FakeDevice {
  emit: (event: RoomEvent) => void = () => undefined;
  loads: string[] = [];
  notices: string[] = [];
  joins = 0;
  asks = 0;
  joinError = '';
  askFails = false;
  offline = false;
  showing: Promise<void> = Promise.resolve();
  linked: FakeDevice[] = [];
  local = $state.raw<LocalPlayback>(IDLE_PLAYBACK);
  playing = $state.raw<RoomMedia | null>(null);
  opening = $state.raw<RoomMedia | null>(null);
  profile = $state.raw<DeviceProfile>({ id: MAIN_PROFILE, name: 'Sem' });
  old = false;
  inPlayer = $state(false);
  hidden = $state(false);
  trailer = $state(false);
  busy = $derived(
    this.trailer || (this.local.phase !== 'error' && (this.opening !== null || (this.playing !== null && !this.local.paused)))
  );
  readonly person: Friend;
  readonly room: RoomSession;
  readonly social: SocialSession;
  readonly together: WatchTogether;
  readonly handoff: DeviceHandoff;
  readonly join: DeviceJoin;
  private readonly network: FakeNetwork;
  private readonly clockOffset: number;
  private readonly stopEffects: () => void;
  private readonly heard = new Map<string, DeviceReport>();
  private loading = 0;
  private speed = 1;

  constructor(network: FakeNetwork, person: Friend, options: DeviceOptions = {}) {
    this.network = network;
    this.person = person;
    this.clockOffset = options.clockOffset ?? 0;
    this.room = this.createRoom();
    const call = this.backend(options.friends ?? []);
    this.social = new SocialSession({ call, channel: () => ({ onmessage: () => undefined }), alias: () => this.alias });
    this.social.name = person.name;
    this.together = this.createTogether();
    this.handoff = this.createHandoff(call);
    this.join = this.createJoin(options.android ?? false);
    this.stopEffects = this.start();
  }

  private playbackPort(): PlaybackPort {
    return {
      load: (media, position) => this.open(media, position),
      stop: async () => this.clear(),
      setPaused: async (paused) => this.set({ paused }),
      seek: (position) => this.set({ position }),
      setSpeed: async (speed) => {
        this.set({});
        this.speed = speed;
      }
    };
  }

  private createRoom() {
    return new RoomSession({
      port: this.playbackPort(), now: this.now, setTimer: this.network.time.setTimer,
      resumeAt: () => 0,
      onLeave: (reason) => this.join.left(reason),
      createTransport: (onEvent) => {
        this.emit = onEvent;
        return new FakeRoomTransport(this.network, this);
      }
    });
  }

  private createTogether() {
    return new WatchTogether({
      room: this.room, social: this.social,
      loadShow: async () => { throw new Error('offline'); },
      quality: () => '1080',
      savedPosition: () => 0,
      unwatchedEpisode: () => undefined,
      follow: () => false,
      ...this.playback()
    });
  }

  private playback() {
    return {
      playbackGeneration: () => this.loading,
      showPlayer: async () => { await this.showing; this.inPlayer = true; },
      currentEpisode: () => this.playing,
      occupiedBy: () => this.room.roomState?.media ?? this.playing,
      play: (media: RoomMedia) => this.play(media),
      stop: async () => this.clear(),
      adopt: () => { if (this.playing) this.room.adopt(this.playing, this.local, 1); }
    };
  }

  private createHandoff(call: BackendCall) {
    return new DeviceHandoff({
      call, now: this.now, setTimer: this.network.time.setTimer,
      room: () => this.room.inRoom ? this.room.generation : null,
      profile: () => this.profile, onInvite: () => this.together.shareCode(),
      onPause: () => { if (this.solo) this.set({ paused: true }); },
      onError: (message) => this.social.notify(message, true),
      onReport: (device, playback) => this.join.reported(device, playback),
      onJoin: (device, invite) => this.join.received(device, invite),
      onJoinFailed: (device, failure) => this.join.failed(device, failure)
    });
  }

  private createJoin(automatic: boolean) {
    return new DeviceJoin({
      automatic, handoff: this.handoff, together: this.together, setTimer: this.network.time.setTimer,
      player: () => ({ busy: this.busy, visible: !this.hidden })
    });
  }

  private start() {
    const stop = $effect.root(() => this.connectEffects());
    this.runPlayer();
    this.repeat(1_000, () => { if (this.handoff.offer?.playing) this.handoff.tick(); });
    this.repeat(60_000, () => { if (!this.hidden) this.handoff.refresh(); });
    return stop;
  }

  get id(): string {
    return friendId(this.person.code);
  }

  get solo(): boolean {
    return this.room.role === 'solo' || this.room.idleHost || (this.room.automatic && this.room.role === 'connecting');
  }

  get position(): number {
    if (this.local.paused || this.local.phase !== 'ready') return this.local.position;
    return this.local.position + ((this.now() - this.local.sampledAt) / 1_000) * this.speed;
  }

  private get alias() {
    return this.profile.id === MAIN_PROFILE ? undefined : { name: this.profile.name, rename: () => undefined };
  }

  switchProfile(profile: DeviceProfile): void {
    this.clear();
    if (this.room.role !== 'solo') void this.reopenRoom();
    this.profile = profile;
  }

  private async reopenRoom(): Promise<void> {
    const { automatic } = this.room;
    await this.together.leave();
    if (automatic) await this.together.openRoom();
  }

  link(...devices: FakeDevice[]): void {
    this.linked = devices;
    this.handoff.connect(devices.map((device) => ({ id: device.id, name: device.person.name })));
  }

  async play(media: RoomMedia, position = 0): Promise<void> {
    if (this.room.active) this.room.load(media, position);
    else {
      await this.open(media, position);
      this.set({ paused: false });
    }
  }

  pause(): void {
    if (this.room.role === 'host' && this.room.roomState?.media) this.room.pause();
    this.set({ paused: true });
  }

  resume(): void {
    this.set({ paused: false });
  }

  stall(): void {
    this.set({ phase: 'buffering' });
  }

  recover(): void {
    this.set({ phase: 'ready' });
  }

  loseConnection(): void {
    const found = this.network.roomOf(this);
    if (found?.peer) this.network.drop(found.room, found.peer, 'lost');
    this.emit({ type: 'closed', reason: 'hostLost' });
  }

  dispose(): void {
    this.stopEffects();
    this.together.dispose();
    this.room.dispose();
    this.handoff.dispose();
    this.join.dispose();
  }

  private readonly now = (): number => this.network.time.now + this.clockOffset;

  private set(patch: Partial<LocalPlayback>): void {
    if (!this.local.loaded) return;
    this.local = { ...this.local, position: this.position, ...patch, sampledAt: this.now() };
  }

  private clear(): void {
    this.loading += 1;
    this.playing = null;
    this.opening = null;
    this.local = IDLE_PLAYBACK;
  }

  private async open(media: RoomMedia, position: number): Promise<void> {
    this.clear();
    const loading = this.loading;
    this.inPlayer = true;
    this.loads.push(`${media.slug}/${media.episode}@${Math.round(position)}`);
    this.opening = media;
    await Promise.resolve();
    if (loading !== this.loading) return;
    this.opening = null;
    this.playing = media;
    this.local = { ...IDLE_PLAYBACK, loaded: true, phase: 'buffering', position, sampledAt: this.now() };
    this.network.time.setTimer(() => {
      if (loading === this.loading) this.set({ phase: 'ready', duration: 1_400, downloaded: true });
    }, LOAD_MS);
  }

  private repeat(ms: number, run: () => void): void {
    this.network.time.setTimer(() => {
      run();
      this.repeat(ms, run);
    }, ms);
  }

  private runPlayer(): void {
    this.network.time.setTimer(() => {
      if (this.local.phase === 'ready' && !this.local.paused) {
        const ended = this.position >= this.local.duration;
        this.set({ position: Math.min(this.position, this.local.duration), paused: ended });
      }
      this.runPlayer();
    }, FRAME_MS);
  }

  private other(id: string): FakeDevice {
    const device = this.linked.find((known) => known.id === id);
    if (!device || device.offline || this.offline) throw new Error('Not reachable');
    return device;
  }

  private sent(profile: DeviceProfile): { profile?: DeviceProfile } {
    return this.old ? {} : { profile };
  }

  private exchangeReports(id: string, { playback, profile }: Required<DeviceReport>): DeviceReport {
    const device = this.other(id);
    const report = { playback, ...this.sent(profile) };
    device.heard.set(this.id, report);
    device.handoff.handleEvent({ type: 'playing', device: this.id, ...report });
    return this.heard.get(id) ?? { playback: null };
  }

  private askToJoin(id: string, profile: DeviceProfile) {
    this.asks += 1;
    if (this.askFails) throw new Error('Not reachable');
    this.other(id).handoff.handleEvent({ type: 'joinAsked', device: this.id, ...this.sent(profile) });
  }

  private roomPass(guest: string | null) {
    const found = this.network.roomOf(this);
    if (!found) throw new Error('You are not in a room.');
    return previewInvite(found.room.host.person).split('#')[0] + '#' + (guest ? this.network.ticket(found.room, guest) : found.peer?.pass ?? found.room.pass);
  }

  private backend(friends: Friend[]): BackendCall {
    return fakeBackend({
      social_profile: () => ({ id: this.id, friends }),
      social_update: () => undefined,
      device_playing: ({ device, ...report }) => this.exchangeReports(device, report),
      device_pause: ({ device, profile }) => {
        this.other(device).handoff.handleEvent({ type: 'pause', ...this.sent(profile) });
      },
      device_join: ({ device, profile }) => this.askToJoin(device, profile),
      device_answer: ({ device, invite }) => {
        this.other(device).handoff.handleEvent({ type: 'joinAnswered', device: this.id, invite });
      },
      room_pass: ({ guest }) => this.roomPass(guest)
    });
  }

  private connectEffects(): void {
    this.trackPlayback();
    this.trackRoom();
    $effect(() => { if (this.social.notice) this.notices.push(this.social.notice.text); });
    $effect(() => { if (!this.solo || this.busy) untrack(() => this.join.cancel()); });
    $effect(() => this.join.update());
    $effect(() => this.reportPlayback());
  }

  private trackPlayback(): void {
    const { room } = this;
    $effect(() => {
      if (!this.inPlayer || this.hidden) {
        if (room.role === 'host' && room.roomState?.media) room.pause();
        this.local;
        untrack(() => { if (!this.local.paused) this.set({ paused: true }); });
      }
    });
    $effect(() => { if (room.role === 'host' || room.role === 'guest') room.localChanged(this.local); });
    $effect(() => room.setAttached(this.inPlayer && !this.trailer && !this.hidden));
  }

  private trackRoom(): void {
    const { room, together } = this;
    $effect(() => { if (room.closeReason) untrack(() => void together.closed()); });
    $effect(() => {
      room.roster;
      room.queue;
      room.roomState;
      room.role;
      room.ownDevice;
      untrack(() => together.syncRoom());
    });
  }

  private reportPlayback(): void {
    const { room, handoff, playing, local } = this;
    const shared = room.active ? room.roomState : null;
    const roomName = room.inRoom ? room.hostName : undefined;
    const shares = playing && (this.solo || playing.magnet === shared?.media?.magnet);
    const media = shares && local.duration > 0 ? roomMediaFrom(playing) : null;
    untrack(() => handoff.update(media && {
      media, playing: shared ? shared.playing : !local.paused, position: shared ? room.position : local.position,
      duration: local.duration, speed: 1, room: shared !== null, roomName
    }));
  }
}
