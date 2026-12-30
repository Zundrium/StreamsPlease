import { Generation } from '$lib/async/generation';
import type { BackendCall } from '$lib/backend/command-contract';
import type { NearbyTarget } from '$lib/nearby/types';
import { errorMessage } from '$lib/shared/errors';
import type { RoomMedia } from '$lib/room/protocol';
import { QueueActions, type QueuePlayback } from '$lib/social/queue-actions';
import { friendNames } from '$lib/social/watching';
import { friendCodeFromInvite, friendId } from '$lib/social/codes';
import { SharedSeries } from '$lib/social/shared-series.svelte';
import { isTorrentLink } from '$lib/torrent/media';
import type { SocialSession } from '$lib/social/session.svelte';
import type { RoomSession } from '$lib/room/session.svelte';
import type { EpisodeIdentity, EpisodePlaybackRequest } from '$lib/player/types';
import type { Friend, Series, SocialRequest, Watching } from '$lib/social/types';
import type { PlaybackQuality } from '$lib/settings/types';
import type { ShowDetails } from '$lib/catalog/types';

type Plan = {
  generation: number;
  mediaSeq: number;
  playback: number;
  episode: EpisodePlaybackRequest;
  details?: ShowDetails;
  accepted: Set<string>;
};

export type Invitation = {
  episode: EpisodePlaybackRequest;
  details?: ShowDetails;
};

type InviteBatch = {
  attempt: number;
  people: Friend[];
  created: boolean;
  watching: Watching | null;
  invitation?: Invitation;
};

export type JoinOutcome = 'joined' | 'failed' | 'cancelled';

type Options = QueuePlayback & {
  room: RoomSession;
  social: SocialSession;
  loadShow: (slug: string, timezone: string, anilistId?: number) => Promise<ShowDetails>;
  quality: () => PlaybackQuality;
  playbackGeneration: () => number;
  savedPosition: (episode: EpisodeIdentity) => number;
  unwatchedEpisode: (series: Series) => string | undefined;
  follow: (series: Series, details?: ShowDetails) => boolean;
  showPlayer: () => Promise<void>;
  currentEpisode: () => EpisodePlaybackRequest | null;
  openingEpisode?: () => EpisodePlaybackRequest | null;
  playingLocally?: () => boolean;
  adopt: () => void;
};

export class WatchTogether {
  panel = $state<'room' | 'friends' | 'queue' | 'invite' | 'sync' | 'tv' | 'devices' | null>(null);
  picker = $state<'invite' | 'sync'>('invite');
  target = $state.raw<Series | null>(null);
  readonly series: SharedSeries;
  readonly queue: QueueActions;
  waiting = $state('');
  opening = $state(false);
  connectingTv = $state(false);
  readonly room: RoomSession;
  readonly social: SocialSession;
  readonly loadShow: Options['loadShow'];
  readonly quality: Options['quality'];
  readonly unwatchedEpisode: Options['unwatchedEpisode'];
  private readonly options: Options;
  private readonly attempts = new Generation();
  private plan: Plan | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private returnToRoom = false;
  private stayClosed = false;
  private codeShared = false;
  private disposed = false;
  private guests = new Set<number>();
  private followedMediaSeq: number | undefined;
  private announcedCheck: number | undefined;

  constructor(options: Options) {
    this.options = options;
    this.room = options.room;
    this.social = options.social;
    this.series = new SharedSeries(this.social, {
      media: () => this.room.roomState?.media ?? null,
      members: () => this.members,
      savedPosition: options.savedPosition,
      follow: options.follow
    });
    this.queue = new QueueActions(options, this.series);
    this.loadShow = options.loadShow;
    this.quality = options.quality;
    this.unwatchedEpisode = options.unwatchedEpisode;
  }

  async init(): Promise<void> {
    const attempt = this.attempts.current;
    await this.social.init();
    if (!this.social.id || this.disposed) return;
    this.series.load();
    if (this.social.startOnline && (this.social.friends.length || this.social.unasked.length) && this.attempts.isCurrent(attempt)) {
      await this.goOnline();
    }
  }

  applyFriends(shared: Friend[]): void {
    const waited = this.social.unasked.length;
    for (const friend of this.social.applyShared(shared)) void this.remove(friend);
    const arrived = !waited && this.social.unasked.length > 0;
    if (arrived && this.social.startOnline && !this.social.friends.length && !this.social.code) void this.goOnline();
  }

  async askWaiting(isActive: () => boolean): Promise<void> {
    if (await this.social.askWaiting(isActive)) await this.hostAfterAdding();
  }

  async goOnline(): Promise<boolean> {
    if (!this.social.id || this.disposed || this.room.role !== 'solo') return false;
    return this.social.friends.length ? this.openRoom() : this.social.goOnline();
  }

  openRoom(): Promise<boolean> {
    return this.host(false, true);
  }

  async openForPlayer(): Promise<void> {
    const wanted = () => Boolean(this.social.id) && this.social.startOnline && !this.stayClosed && !this.returnToRoom
      && this.room.role === 'solo' && !this.room.error && !this.room.closeReason;
    if (!wanted()) return;
    await this.room.closing;
    if (wanted()) await this.openRoom();
  }

  async endRoom(): Promise<void> {
    this.stayClosed = true;
    await this.leave();
  }

  async watchOnTv(call: BackendCall, target?: NearbyTarget): Promise<void> {
    if (this.disposed || this.connectingTv || this.room.role === 'connecting' || this.room.link !== 'connected') return;
    this.connectingTv = true;
    try {
      if (this.room.role === 'solo' && !await this.host(false, true, Boolean(target))) return;
      if (!this.disposed && this.room.inRoom) await this.pairTv(call, target);
    } finally {
      this.connectingTv = false;
      if (!this.disposed && !this.room.remote) this.syncCurrentEpisode();
    }
  }

  private async pairTv(call: BackendCall, target?: NearbyTarget): Promise<void> {
    const generation = this.room.generation;
    const current = () => !this.disposed && this.room.generation === generation;
    const playing = this.options.playingLocally?.() ? this.options.currentEpisode()?.magnet : undefined;
    try {
      const pass = target ? await call('room_tv_nearby', { ...target, name: this.social.name }) : await this.scanTv(call, current);
      if (pass !== undefined && current()) await this.connectRemote(pass, current, playing);
    } catch (reason) {
      if (target && current()) throw reason;
      if (current()) this.social.notify(errorMessage(reason), true);
    }
  }

  private async scanTv(call: BackendCall, current: () => boolean): Promise<string | undefined> {
    const code = await call('device_scan', { tv: true });
    if (!code || !current()) return;
    if (this.room.link !== 'connected') throw new Error('Wait for the room to reconnect and scan again.');
    return call('room_tv_send', { code, name: this.social.name });
  }

  private shareWithTv(playing?: string): void {
    if (this.room.role !== 'host' || this.room.roomState?.media || this.waiting) return;
    const current = this.options.currentEpisode();
    const episode = current ?? this.options.openingEpisode?.();
    if (!episode || this.series.missing(episode).length) return;
    if (current) {
      this.options.adopt();
      if (playing && current.magnet === playing) this.room.play();
    } else this.room.load(episode, this.series.resume(episode));
  }

  private async connectRemote(pass: string | null, current: () => boolean, playing?: string): Promise<void> {
    this.shareWithTv(playing);
    await this.room.useRemote(pass);
    if (!current() || !this.room.remote) return;
    this.close();
    await this.options.showPlayer();
  }

  async reconnectRemote(): Promise<void> {
    if (await this.room.reconnectRemote(this.social.name)) this.syncRoom();
    else if (this.room.role === 'solo' && this.room.error) this.panel = 'room';
  }

  shareCode(): void {
    this.codeShared = true;
  }

  async add(code: string): Promise<boolean> {
    const added = await this.social.send(code, { type: 'add' });
    if (added) await this.hostAfterAdding();
    return added;
  }

  private async hostAfterAdding(): Promise<void> {
    if (!this.social.code || !this.social.friends.length) return;
    if (this.room.role === 'solo') await this.openRoom();
    else if (this.room.role === 'guest' && this.social.startOnline && this.social.friends.length === 1) this.returnToRoom = true;
  }

  get canShareEpisode(): boolean {
    const episode = this.options.currentEpisode();
    return this.room.automatic && this.room.role === 'host' && (this.room.roster.length > 1 || this.room.ownDevice !== null)
      && !this.room.roomState?.media && !this.waiting && episode !== null && !this.series.missing(episode).length;
  }

  shareEpisode(): void {
    if (!this.canShareEpisode) return;
    this.options.adopt();
    if (this.room.error) this.panel = 'room';
  }

  syncCurrentEpisode(): void {
    if (!this.connectingTv && this.room.automatic && (this.codeShared || this.members.length || this.room.ownDevice)) this.shareEpisode();
  }

  get canPlayLink(): boolean {
    return this.room.role !== 'connecting' && !this.room.roomState?.media && !this.queue.current && !this.waiting;
  }

  playLink(media: RoomMedia): boolean {
    if (!this.canPlayLink) return false;
    if (!this.room.active) {
      void this.options.play(media);
    } else if (this.room.role === 'host') {
      if (!this.room.load(media, this.series.resume(media))) return false;
    } else if (!this.queue.add(media)) return false;
    this.close();
    return true;
  }

  private announceCheck(): void {
    const { stage, epoch } = this.room.roomState ?? {};
    if (stage !== 'check' || this.announcedCheck === epoch) return;
    this.announcedCheck = epoch;
    this.social.notify('Everyone has loaded. Select Ready in the player to start.');
  }

  get members(): string[] {
    const codes = [this.room.ownDevice?.friendCode, ...this.room.roster.map((person) => person.friendCode)];
    return [...new Set(codes.map(friendId))].filter((id) => id !== this.social.id && this.social.friend(id)).sort();
  }

  openPicker(series: Series, picker: 'invite' | 'sync' = 'invite'): void {
    this.target = series;
    this.picker = picker;
    this.panel = picker;
  }

  close = (): void => {
    this.panel = null;
    this.target = null;
    this.room.dismissNotice();
  };

  async remove(friend: Friend): Promise<void> {
    if (await this.social.remove(friend)) {
      this.series.removeFriend(friendId(friend.code));
      if (!this.social.friends.length && this.room.automatic) await this.leave();
    }
  }

  async host(adopt: boolean, automatic = false, nearby = false): Promise<boolean> {
    if (this.disposed || this.room.role !== 'solo' || this.social.connecting) return false;
    if (automatic && !this.social.id) return false;
    this.reset();
    this.stayClosed = false;
    const attempt = this.attempts.current;
    const hosted = await this.room.host(this.social.name, automatic, nearby);
    if (!this.attempts.isCurrent(attempt)) return false;
    if (!hosted) return this.hostFailed(automatic);
    const code = friendCodeFromInvite(this.room.invite);
    if (friendId(code) === this.social.id) this.social.code = code;
    if (adopt) this.options.adopt();
    return true;
  }

  private hostFailed(automatic: boolean): false {
    this.stayClosed = true;
    if (automatic) this.social.notify(this.room.error || 'Your room could not open. Try again in the player.', true);
    else this.panel = 'room';
    return false;
  }

  async joinFriend(person: Friend, selected: () => boolean = () => true): Promise<void> {
    if (this.opening || this.plan || this.room.role === 'connecting' || this.room.role === 'guest') return;
    const attempt = this.attempts.current;
    const panel = this.panel;
    const current = () => this.attempts.isCurrent(attempt) && this.panel === panel && selected();
    this.opening = true;
    try {
      await this.joinAvailableRoom(person, current);
    } finally {
      this.opening = false;
    }
  }

  private async joinAvailableRoom(person: Friend, current: () => boolean): Promise<void> {
    const status = await this.social.checkFriend(person, current);
    if (status === undefined || !current()) return;
    if (!status?.rejoin) {
      this.social.notify(person.name + '’s room is no longer available.', true);
      return;
    }
    await this.join(status.rejoin);
  }

  async join(invite: string, automatic = false, onConnected?: () => void): Promise<JoinOutcome> {
    if (this.social.connecting || this.room.role === 'connecting') return 'failed';
    if (!this.validInvite(invite.trim(), automatic)) return 'failed';
    this.reset(this.room.automatic || this.returnToRoom);
    const attempt = this.attempts.current;
    const joined = await this.room.join(invite, this.social.name, onConnected);
    if (!this.attempts.isCurrent(attempt)) return 'cancelled';
    if (!joined) return this.joinFailed(automatic);
    this.close();
    this.syncRoom();
    await this.options.showPlayer();
    return 'joined';
  }

  private validInvite(invite: string, automatic: boolean): boolean {
    const hostId = friendId(friendCodeFromInvite(invite));
    if (hostId && hostId !== this.social.id) return true;
    if (automatic) return false;
    this.room.error = hostId ? 'This is your own room code.'
      : invite.startsWith('sproom1:') ? 'Both people need to update StreamsPlease to join this room.'
      : 'Enter a complete room code starting with sproom2:.';
    this.panel = 'room';
    return false;
  }

  private async joinFailed(automatic: boolean): Promise<JoinOutcome> {
    if (automatic) this.room.dismissNotice();
    else this.panel = 'room';
    const { error } = this.room;
    if (await this.restoreHost()) this.room.error = error;
    return 'failed';
  }

  async answer(request: SocialRequest, accepted: boolean): Promise<void> {
    const answer = await this.social.answer(request, accepted);
    if (!answer) return;
    if (request.type === 'sync') this.series.link(request.series, friendId(request.from.code));
    else if (answer.invite) await this.join(answer.invite);
    else await this.hostAfterAdding();
  }

  async sendInvites(people: Friend[], invitation?: Invitation): Promise<void> {
    if (!this.canInvite(people, invitation)) return;
    const playback = this.options.playbackGeneration();
    const created = this.room.role === 'solo';
    this.opening = true;
    try {
      if (created && !(await this.host(!invitation))) return;
    } finally {
      this.opening = false;
    }
    const batch = this.prepareInvites(people, invitation, playback, created);
    if (!batch) return;
    const results = await Promise.all(people.map((friend) => this.inviteFriend(friend, batch)));
    if (this.attempts.isCurrent(batch.attempt)) await this.finishInvites(batch, results);
  }

  private canInvite(people: Friend[], invitation?: Invitation): boolean {
    if (!people.length || this.opening || this.plan || this.social.connecting) return false;
    if (this.room.role === 'guest' || this.room.role === 'connecting' || this.room.locked) {
      this.social.notify('Only the host of an unlocked room can invite friends.', true);
      return false;
    }
    if (invitation && this.room.roomState?.media) {
      this.social.notify('Stop the current room episode before inviting someone to another one.', true);
      return false;
    }
    return true;
  }

  private prepareInvites(people: Friend[], invitation: Invitation | undefined, playback: number, created: boolean): InviteBatch | null {
    if (playback !== this.options.playbackGeneration()) {
      this.social.notify('Playback changed. Select the episode again.', true);
      return null;
    }
    const attempt = this.attempts.current;
    const media = invitation?.episode ?? this.room.roomState?.media ?? this.options.currentEpisode();
    const watching = media ? { title: media.title, episode: media.episode } : null;
    if (invitation) this.planEpisode(invitation, playback);
    if (this.panel === 'invite') this.close();
    return { attempt, people, created, invitation, watching };
  }

  private planEpisode(invitation: Invitation, playback: number): void {
    this.plan = {
      ...invitation,
      playback,
      generation: this.room.generation,
      mediaSeq: this.room.roomState?.mediaSeq ?? 0,
      accepted: new Set()
    };
    this.waiting = invitation.episode.title;
    this.timer = setTimeout(() => {
      this.clearPlan();
      this.social.notify('The invitation expired. You can invite your friends again.', true);
    }, 120_000);
  }

  private async inviteFriend(friend: Friend, { attempt, invitation, watching }: InviteBatch): Promise<boolean> {
    const accepted = await this.social.send(friend.code, { type: 'invite', watching });
    if (accepted && this.attempts.isCurrent(attempt)) {
      if (invitation && this.plan?.episode === invitation.episode) this.plan.accepted.add(friendId(friend.code));
      this.syncRoom();
    }
    return accepted;
  }

  private async finishInvites({ people, invitation, created }: InviteBatch, results: boolean[]): Promise<void> {
    const refused = people.filter((_, index) => !results[index]).map((friend) => friendId(friend.code));
    const needed = invitation ? this.series.missing(invitation.episode).filter((friend) => refused.includes(friendId(friend.code))) : [];
    if (invitation && needed.length) {
      this.social.notify(`${invitation.episode.title} is synced with ${friendNames(needed)}, who did not join. Unsync the series to watch without them.`, true);
    }
    if (results.some(Boolean) && !needed.length) return;
    if (this.plan?.episode === invitation?.episode) this.clearPlan();
    if (created && !results.some(Boolean) && this.room.roster.length === 1 && !this.room.roomState?.media) await this.leave();
  }

  startTogether(invitation: Invitation): void {
    if (this.room.role !== 'host' || !this.members.length || this.series.missing(invitation.episode).length) return;
    this.startEpisode(invitation);
  }

  private startEpisode({ episode, details }: Invitation): void {
    if (this.room.load(episode, this.series.resume(episode))) {
      this.follow(episode, details);
      this.close();
    } else {
      this.panel = 'room';
    }
  }

  async playSynced(episode: EpisodePlaybackRequest): Promise<void> {
    if (this.waiting) this.social.notify('You already have an episode invitation pending.', true);
    else await this.sendInvites(this.series.missing(episode), { episode });
  }

  private follow(series: Series, details?: ShowDetails): void {
    const mediaSeq = this.room.roomState?.mediaSeq;
    if (this.followedMediaSeq === mediaSeq) return;
    this.followedMediaSeq = mediaSeq;
    if (this.options.follow(series, details)) this.social.notify(`${series.title} was added to your library.`);
  }

  syncRoom(): void {
    this.syncFriendCode();
    if (this.room.automatic && this.room.role === 'host') this.trackArrivals();
    this.queue.announceAdditions();
    this.announceCheck();
    this.queue.dropUnavailable();
    const members = this.members;
    const media = this.room.roomState?.media;
    if (media && !isTorrentLink(media) && !this.plan && this.room.roster.length > 1) this.follow(media);
    if (this.plan) this.syncPlan(this.plan, members);
  }

  private syncFriendCode(): void {
    const ownCode = this.room.role === 'host' ? friendCodeFromInvite(this.room.invite)
      : this.room.selfCode || this.room.roster.find((person) => person.id === this.room.selfId)?.friendCode;
    if (ownCode && friendId(ownCode) === this.social.id) this.social.code = ownCode;
  }

  private trackArrivals(): void {
    const guests = this.room.roster.filter((person) => !person.host || this.room.ownDevice);
    const arrivals = guests.filter((person) => !this.guests.has(person.id));
    this.guests = new Set(guests.map((person) => person.id));
    const friend = arrivals.find((person) => !person.host);
    if (friend) this.social.notify(friend.name + ' joined your room.');
    if (arrivals.length) this.syncCurrentEpisode();
  }

  private syncPlan(plan: Plan, members: string[]): void {
    if (this.room.role !== 'host' || this.room.generation !== plan.generation ||
      this.room.roomState?.mediaSeq !== plan.mediaSeq || plan.playback !== this.options.playbackGeneration()) {
      this.clearPlan();
      return;
    }
    if (!members.some((id) => plan.accepted.has(id)) || this.series.missing(plan.episode).length) return;
    this.clearPlan();
    this.startEpisode(plan);
  }

  private clearPlan(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.plan = null;
    this.waiting = '';
  }

  private reset(returnToRoom = false): void {
    this.attempts.next();
    this.clearPlan();
    this.followedMediaSeq = undefined;
    this.announcedCheck = undefined;
    this.returnToRoom = returnToRoom;
    this.codeShared = false;
    this.guests.clear();
    this.social.resetConnection();
  }

  private async restoreHost(): Promise<boolean> {
    if (!this.returnToRoom) return false;
    const attempt = this.attempts.current;
    await this.room.closing;
    return this.attempts.isCurrent(attempt) && this.openRoom();
  }

  async closed(): Promise<void> {
    const reason = this.room.closeReason;
    if (!reason) return;
    this.reset(this.returnToRoom);
    if (await this.restoreHost()) {
      this.social.notify(reason === 'removed' ? 'The host removed you from the room.' : 'The room closed. Your own room is open again.');
    } else if (this.room.role === 'solo') this.panel = 'room';
  }

  async leave(): Promise<void> {
    const resume = (this.room.role === 'guest' || this.room.role === 'connecting') && this.returnToRoom;
    this.reset();
    const attempt = this.attempts.current;
    await this.room.leave();
    if (resume && this.attempts.isCurrent(attempt)) await this.openRoom();
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
    this.social.dispose();
  }
}
