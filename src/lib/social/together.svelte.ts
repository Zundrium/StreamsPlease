import { Generation } from '$lib/async/generation';
import { MAX_QUEUE_ITEMS } from '$lib/room/protocol';
import { isSameEpisode } from '$lib/room/queue';
import { friendCodeFromInvite, friendId } from '$lib/social/codes';
import { markSeries, parseMarks, sameGroup, sameSeries, sharedPosition } from '$lib/social/watching';
import type { Series, WatchMark } from '$lib/social/watching';
import type { SocialSession } from '$lib/social/session.svelte';
import type { RoomSession } from '$lib/room/session.svelte';
import type { EpisodePlaybackRequest, Friend, PlaybackQuality, SocialRequest, SubsPleaseShowResponse, Watching } from '$lib/types';

type Plan = {
  generation: number;
  mediaSeq: number;
  playback: number;
  episode: EpisodePlaybackRequest;
  details: SubsPleaseShowResponse;
  startAt: number;
  accepted: Set<string>;
};

export type Invitation = {
  episode: EpisodePlaybackRequest;
  details: SubsPleaseShowResponse;
};

type Options = {
  room: RoomSession;
  social: SocialSession;
  loadShow: (slug: string, timezone: string, anilistId?: number) => Promise<SubsPleaseShowResponse>;
  quality: () => PlaybackQuality;
  playbackGeneration: () => number;
  follow: (series: Series, details?: SubsPleaseShowResponse) => boolean;
  showPlayer: () => Promise<void>;
  currentEpisode: () => EpisodePlaybackRequest | null;
  adopt: () => void;
};

export class WatchTogether {
  panel = $state<'room' | 'friends' | 'invite' | null>(null);
  target = $state.raw<Series | null>(null);
  marks = $state.raw<WatchMark[]>([]);
  waiting = $state('');
  opening = $state(false);
  readonly room: RoomSession;
  readonly social: SocialSession;
  readonly loadShow: Options['loadShow'];
  readonly quality: Options['quality'];
  private readonly options: Options;
  private readonly attempts = new Generation();
  private plan: Plan | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private accepted: { id: string; watching: Watching | null } | null = null;
  private returnToFriends = false;
  private disposed = false;
  private guests = new Set<number>();
  private unmarkedMediaSeq: number | undefined;
  private followedMediaSeq: number | undefined;
  private seenQueueItem: number | undefined;
  private tracking: { series: Series; members: string[]; before?: WatchMark; mediaSeq: number } | null = null;

  constructor(options: Options) {
    this.options = options;
    this.room = options.room;
    this.social = options.social;
    this.loadShow = options.loadShow;
    this.quality = options.quality;
  }

  private get storageKey(): string {
    return 'streamsplease.watching.v1.' + this.social.id;
  }

  async init(): Promise<void> {
    const attempt = this.attempts.current;
    await this.social.init();
    if (!this.social.id || this.disposed) return;
    try {
      const raw: unknown = JSON.parse(window.localStorage.getItem(this.storageKey) ?? '[]');
      this.marks = parseMarks(raw, this.social.friends.map((friend) => friendId(friend.code)));
    } catch {
      this.marks = [];
    }
    if (this.social.startOnline && this.social.friends.length && this.attempts.isCurrent(attempt)) {
      await this.host(false, true);
    }
  }

  async goOnline(): Promise<boolean> {
    if (!this.social.id || this.disposed || this.room.role !== 'solo') return false;
    return this.social.friends.length ? this.host(false, true) : this.social.goOnline();
  }

  async add(code: string): Promise<boolean> {
    const added = await this.social.send(code, { type: 'add' });
    if (added) await this.hostAfterAdding();
    return added;
  }

  private async hostAfterAdding(): Promise<void> {
    if (!this.social.code || !this.social.friends.length) return;
    if (this.room.role === 'solo') await this.host(false, true);
    else if (this.room.role === 'guest' && this.social.startOnline && this.social.friends.length === 1) this.returnToFriends = true;
  }

  get canShareEpisode(): boolean {
    return this.room.automatic && this.room.role === 'host' && this.room.roster.length > 1
      && !this.room.roomState?.media && !this.waiting && Boolean(this.options.currentEpisode());
  }

  shareEpisode(): void {
    if (!this.canShareEpisode) return;
    this.options.adopt();
    if (this.room.error) this.panel = 'room';
  }

  syncCurrentEpisode(): void {
    if (this.room.automatic && this.members.length) this.shareEpisode();
  }

  get canQueue(): boolean {
    return this.room.role === 'guest' || (this.room.role === 'host' && !this.room.idleHost);
  }

  isQueued(episode: Pick<EpisodePlaybackRequest, 'slug' | 'anilistId' | 'episode'>): boolean {
    return this.room.queue?.some((item) => isSameEpisode(item, episode)) ?? false;
  }

  enqueue(episode: EpisodePlaybackRequest): void {
    if (!this.canQueue) return;
    const label = `${episode.title} · Episode ${episode.episode}`;
    const playing = this.room.roomState?.media;
    if (playing && isSameEpisode(playing, episode)) this.social.notify(`${label} is already playing.`);
    else if (this.isQueued(episode)) this.social.notify(`${label} is already in the queue.`);
    else if ((this.room.queue?.length ?? 0) >= MAX_QUEUE_ITEMS) {
      this.social.notify('The queue is full. Remove an episode first.', true);
    } else if (this.room.enqueue(episode)) this.social.notify(`${label} was added to the queue.`);
    else this.social.notify(this.room.error || 'The episode was not added. Try again in a moment.', true);
  }

  dequeue(id: number): void {
    if (!this.room.dequeue(id)) this.social.notify('The episode was not removed. Try again in a moment.', true);
  }

  private announceQueue(): void {
    const { queue, selfId } = this.room;
    const newest = queue?.at(-1);
    const seen = this.seenQueueItem;
    this.seenQueueItem = queue ? Math.max(seen ?? 0, newest?.id ?? 0) : undefined;
    if (seen === undefined || !newest || newest.id <= seen || newest.addedBy === selfId) return;
    this.social.notify(`${newest.addedByName} added ${newest.title} · Episode ${newest.episode} to the queue.`);
  }

  private save(marks: WatchMark[]): void {
    if (marks === this.marks || !this.social.id) return;
    this.marks = marks;
    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(marks));
    } catch {
      this.social.notify('Your shared progress could not be saved on this device.', true);
    }
  }

  groups(series: Series): WatchMark[] {
    return this.marks.filter((mark) => sameSeries(mark, series));
  }

  names(members: string[]): string {
    return members.map((id) => this.social.friend(id)?.name).filter(Boolean).join(', ');
  }

  get members(): string[] {
    return this.room.roster.filter((person) => person.id !== this.room.selfId)
      .map((person) => friendId(person.friendCode)).filter((id) => this.social.friend(id)).sort();
  }

  badge(series: Series): string {
    const ids = [...new Set(this.groups(series).flatMap((mark) => mark.members))];
    return this.names(ids);
  }

  openPicker(series: Series): void {
    this.target = series;
    this.panel = 'invite';
  }

  close = (): void => {
    this.panel = null;
    this.target = null;
    this.room.dismissNotice();
  };

  mark(series: Series, members: string[], details?: SubsPleaseShowResponse): boolean {
    if (!members.length || members.some((id) => !this.social.friend(id))) return false;
    this.save(markSeries(this.marks, series, members));
    return this.options.follow(series, details);
  }

  unmark(series: Series, members: string[]): void {
    if (this.tracking && sameSeries(this.tracking.series, series) && sameGroup(this.tracking.members, members)) {
      this.unmarkedMediaSeq = this.room.roomState?.mediaSeq;
      this.tracking = null;
    }
    this.save(this.marks.filter((mark) => !sameSeries(mark, series) || !sameGroup(mark.members, members)));
  }

  async remove(friend: Friend): Promise<void> {
    if (await this.social.remove(friend)) {
      const id = friendId(friend.code);
      if (this.tracking?.members.includes(id)) this.tracking = null;
      if (this.accepted?.id === id) this.accepted = null;
      this.save(this.marks.filter((mark) => !mark.members.includes(id)));
      if (!this.social.friends.length && this.room.automatic) await this.leave();
    }
  }

  record(episode: EpisodePlaybackRequest, position: number, duration: number): void {
    const media = this.room.roomState?.media;
    if (!media || media.magnet !== episode.magnet || media.episode !== episode.episode
      || !sameSeries(media, episode)) return;
    const members = this.members;
    if (!members.length || (this.tracking && !sameGroup(this.tracking.members, members))) return;
    if (!this.groups(episode).some((mark) => sameGroup(mark.members, members))) return;
    this.save(markSeries(this.marks, episode, members, { episode: episode.episode, position, duration }));
  }

  resume(episode: EpisodePlaybackRequest): number | undefined {
    const members = this.members;
    if (!members.length) return undefined;
    const group = this.groups(episode).find((mark) => sameGroup(mark.members, members));
    return sharedPosition(group, episode.episode);
  }

  async host(adopt: boolean, automatic = false): Promise<boolean> {
    if (this.disposed || this.room.role !== 'solo' || this.social.connecting) return false;
    if (automatic && (!this.social.id || !this.social.friends.length)) return false;
    this.reset();
    const attempt = this.attempts.current;
    const hosted = await this.room.host(this.social.name, automatic);
    if (!this.attempts.isCurrent(attempt)) return false;
    if (!hosted) {
      if (automatic) this.social.notify(this.room.error || 'Could not go online. Try again in Friends.', true);
      else this.panel = 'room';
      return false;
    }
    const code = friendCodeFromInvite(this.room.invite);
    if (friendId(code) === this.social.id) this.social.code = code;
    if (adopt) this.options.adopt();
    return true;
  }

  async joinFriend(person: Friend, selected: () => boolean = () => true): Promise<void> {
    if (this.opening || this.plan || this.room.role === 'connecting' || this.room.role === 'guest') return;
    const attempt = this.attempts.current;
    const panel = this.panel;
    const current = () => this.attempts.isCurrent(attempt) && this.panel === panel && selected();
    this.opening = true;
    try {
      const status = await this.social.checkFriend(person, current);
      if (status === undefined || !current()) return;
      if (!status?.rejoin) {
        this.social.notify(person.name + '’s room is no longer available.', true);
        return;
      }
      await this.join(status.rejoin, null);
    } finally {
      this.opening = false;
    }
  }

  async join(invite: string, watching?: Watching | null): Promise<void> {
    if (this.social.connecting || this.room.role === 'connecting') return;
    const hostId = friendId(friendCodeFromInvite(invite.trim()));
    if (!hostId || hostId === this.social.id) {
      this.room.error = hostId ? 'This is your own room code.'
        : invite.trim().startsWith('sproom1:') ? 'Both people need to update StreamsPlease to join this room.'
        : 'Enter a complete room code starting with sproom2:.';
      this.panel = 'room';
      return;
    }
    this.reset(this.room.automatic || this.returnToFriends);
    const attempt = this.attempts.current;
    this.accepted = watching === undefined ? null : { id: hostId, watching };
    const joined = await this.room.join(invite, this.social.name);
    if (!this.attempts.isCurrent(attempt)) return;
    if (!joined) {
      this.accepted = null;
      this.panel = 'room';
      const error = this.room.error;
      if (await this.restoreHost()) this.room.error = error;
      return;
    }
    this.close();
    this.syncRoom();
    await this.options.showPlayer();
  }

  async answer(request: SocialRequest, accepted: boolean): Promise<void> {
    const invite = await this.social.answer(request, accepted);
    if (invite && request.type === 'invitation') await this.join(invite, request.watching);
    else if (accepted && request.type === 'friendRequest') await this.hostAfterAdding();
  }

  async sendInvites(people: Friend[], invitation?: Invitation): Promise<void> {
    if (!people.length || this.opening || this.plan || this.social.connecting) return;
    if (this.room.role === 'guest' || this.room.role === 'connecting' || this.room.locked) {
      this.social.notify('Only the host of an unlocked room can invite friends.', true);
      return;
    }
    if (invitation && this.room.roomState?.media) {
      this.social.notify('Stop the current room episode before inviting someone to another one.', true);
      return;
    }
    const originalPlayback = this.options.playbackGeneration();
    const created = this.room.role === 'solo';
    this.opening = true;
    try {
      if (created && !(await this.host(!invitation))) return;
    } finally {
      this.opening = false;
    }
    if (originalPlayback !== this.options.playbackGeneration()) {
      this.social.notify('Playback changed. Select the episode again.', true);
      return;
    }
    const attempt = this.attempts.current;
    const media = invitation?.episode ?? this.room.roomState?.media ?? this.options.currentEpisode();
    const watching = media ? { title: media.title, episode: media.episode } : null;
    const members = people.map((friend) => friendId(friend.code));
    if (invitation) {
      const mark = this.groups(invitation.episode).find((group) => sameGroup(group.members, members));
      this.plan = {
        ...invitation,
        playback: originalPlayback,
        generation: this.room.generation,
        mediaSeq: this.room.roomState?.mediaSeq ?? 0,
        startAt: sharedPosition(mark, invitation.episode.episode),
        accepted: new Set()
      };
      this.waiting = watching?.title ?? '';
      this.timer = setTimeout(() => {
        this.clearPlan();
        this.social.notify('The invitation expired. You can invite your friends again.', true);
      }, 120_000);
    }
    if (this.panel === 'invite') this.close();
    const results = await Promise.all(people.map(async (friend) => {
      const accepted = await this.social.send(friend.code, { type: 'invite', watching });
      if (accepted && this.attempts.isCurrent(attempt)) {
        const id = friendId(friend.code);
        if (!invitation) this.accepted = { id, watching };
        else if (this.plan?.episode === invitation.episode) this.plan.accepted.add(id);
        this.syncRoom();
      }
      return accepted;
    }));
    if (!this.attempts.isCurrent(attempt) || results.some(Boolean)) return;
    if (this.plan?.episode === invitation?.episode) this.clearPlan();
    if (created && this.room.roster.length === 1 && !this.room.roomState?.media) await this.leave();
  }

  startTogether({ episode, details }: Invitation): void {
    if (this.room.role !== 'host' || !this.members.length) return;
    if (this.room.load(episode, this.resume(episode) ?? 0)) {
      this.track(episode, this.members, details);
      this.close();
    } else {
      this.panel = 'room';
    }
  }

  private track(series: Series, members: string[], details?: SubsPleaseShowResponse): void {
    const previous = this.tracking;
    const mediaSeq = this.room.roomState?.mediaSeq ?? 0;
    if (previous && previous.mediaSeq === mediaSeq && sameSeries(previous.series, series)
      && previous.members.length < members.length && previous.members.every((id) => members.includes(id))) {
      const others = this.marks.filter((mark) => !sameSeries(mark, series) || !sameGroup(mark.members, previous.members));
      this.save(previous.before ? [...others, previous.before] : others);
    }
    const before = this.groups(series).find((group) => sameGroup(group.members, members));
    this.tracking = { series, members, before, mediaSeq };
    if (this.mark(series, members, details)) {
      this.social.notify(`${series.title} was added to your library. Watching with ${this.names(members)}.`);
    }
  }

  // Guests who joined by code are not friends, so there is nobody to link the series with.
  private followWithoutFriends(series: Series, mediaSeq: number): void {
    if (this.followedMediaSeq === mediaSeq) return;
    this.followedMediaSeq = mediaSeq;
    if (this.options.follow(series)) this.social.notify(`${series.title} was added to your library.`);
  }

  syncRoom(): void {
    const ownCode = this.room.role === 'host' ? friendCodeFromInvite(this.room.invite)
      : this.room.roster.find((person) => person.id === this.room.selfId)?.friendCode;
    if (ownCode && friendId(ownCode) === this.social.id) this.social.code = ownCode;
    if (this.room.automatic && this.room.role === 'host') {
      const guests = this.room.roster.filter((person) => !person.host);
      const arrival = guests.find((person) => !this.guests.has(person.id));
      this.guests = new Set(guests.map((person) => person.id));
      if (arrival) {
        this.social.notify(arrival.name + ' joined your room.');
        this.syncCurrentEpisode();
      }
    }
    this.announceQueue();
    const members = this.members;
    const media = this.room.roomState?.media;
    if (!media || (this.tracking && !sameSeries(this.tracking.series, media))) this.tracking = null;
    const expected = this.accepted?.watching;
    if (media && this.accepted && members.includes(this.accepted.id) &&
      (!expected || (expected.title === media.title && expected.episode === media.episode))) {
      this.accepted = null;
      this.track(media, members);
    } else if (media && members.length && !this.tracking && !this.plan
      && this.unmarkedMediaSeq !== this.room.roomState?.mediaSeq) {
      this.track(media, members);
    } else if (media && this.tracking && members.length > this.tracking.members.length
      && this.tracking.members.every((id) => members.includes(id))) {
      this.track(media, members);
    }
    if (media && !members.length && !this.plan && this.room.roster.length > 1) {
      this.followWithoutFriends(media, this.room.roomState?.mediaSeq ?? 0);
    }
    const plan = this.plan;
    if (!plan) return;
    if (this.room.role !== 'host' || this.room.generation !== plan.generation ||
      this.room.roomState?.mediaSeq !== plan.mediaSeq || plan.playback !== this.options.playbackGeneration()) {
      this.clearPlan();
      return;
    }
    if (!members.some((id) => plan.accepted.has(id))) return;
    this.clearPlan();
    if (this.room.load(plan.episode, this.resume(plan.episode) || plan.startAt)) {
      this.track(plan.episode, members, plan.details);
      this.close();
    } else {
      this.panel = 'room';
    }
  }

  private clearPlan(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.plan = null;
    this.waiting = '';
  }

  private reset(returnToFriends = false): void {
    this.attempts.next();
    this.clearPlan();
    this.accepted = null;
    this.tracking = null;
    this.unmarkedMediaSeq = undefined;
    this.followedMediaSeq = undefined;
    this.returnToFriends = returnToFriends;
    this.guests.clear();
    this.social.resetConnection();
  }

  private async restoreHost(): Promise<boolean> {
    if (!this.returnToFriends || !this.social.friends.length) return false;
    const attempt = this.attempts.current;
    await this.room.closing;
    return this.attempts.isCurrent(attempt) && this.host(false, true);
  }

  async closed(): Promise<void> {
    const reason = this.room.closeReason;
    if (!reason) return;
    this.reset(this.returnToFriends);
    this.panel = 'room';
    if (await this.restoreHost()) this.social.notify(reason === 'removed' ? 'The host removed you from the room.' : 'The room closed. Your friends can join you again.');
  }

  async leave(): Promise<void> {
    const resume = this.room.role === 'guest' && this.returnToFriends;
    this.reset();
    const attempt = this.attempts.current;
    await this.room.leave();
    if (resume && this.attempts.isCurrent(attempt)) await this.host(false, true);
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
    this.social.dispose();
  }
}
