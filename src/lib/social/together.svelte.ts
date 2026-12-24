import { Generation } from '$lib/async/generation';
import { MAX_PARTICIPANTS, MAX_QUEUE_ITEMS } from '$lib/room/protocol';
import { isSameEpisode } from '$lib/room/queue';
import { friendCodeFromInvite, friendId } from '$lib/social/codes';
import { markSeries, parseMarks, sameSeries, sharedPosition } from '$lib/social/watching';
import type { Series, WatchMark } from '$lib/social/watching';
import type { SocialSession } from '$lib/social/session.svelte';
import type { RoomSession } from '$lib/room/session.svelte';
import type { EpisodePlaybackRequest, Friend, PlaybackQuality, SocialRequest, SubsPleaseShowResponse } from '$lib/types';

type Plan = {
  generation: number;
  mediaSeq: number;
  playback: number;
  episode: EpisodePlaybackRequest;
  details?: SubsPleaseShowResponse;
  accepted: Set<string>;
};

export type Invitation = {
  episode: EpisodePlaybackRequest;
  details?: SubsPleaseShowResponse;
};

type Identity = Pick<Series, 'slug' | 'anilistId'>;

type Options = {
  room: RoomSession;
  social: SocialSession;
  loadShow: (slug: string, timezone: string, anilistId?: number) => Promise<SubsPleaseShowResponse>;
  quality: () => PlaybackQuality;
  playbackGeneration: () => number;
  savedPosition: (episode: Identity & { episode: string }) => number;
  unwatchedEpisode: (series: Series) => string | undefined;
  follow: (series: Series, details?: SubsPleaseShowResponse) => boolean;
  showPlayer: () => Promise<void>;
  currentEpisode: () => EpisodePlaybackRequest | null;
  adopt: () => void;
};

export class WatchTogether {
  panel = $state<'room' | 'friends' | 'invite' | 'sync' | null>(null);
  picker = $state<'invite' | 'sync'>('invite');
  target = $state.raw<Series | null>(null);
  marks = $state.raw<WatchMark[]>([]);
  waiting = $state('');
  opening = $state(false);
  readonly room: RoomSession;
  readonly social: SocialSession;
  readonly loadShow: Options['loadShow'];
  readonly quality: Options['quality'];
  readonly unwatchedEpisode: Options['unwatchedEpisode'];
  private readonly options: Options;
  private readonly attempts = new Generation();
  private plan: Plan | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private returnToFriends = false;
  private disposed = false;
  private guests = new Set<number>();
  private followedMediaSeq: number | undefined;
  private seenQueueItem: number | undefined;

  constructor(options: Options) {
    this.options = options;
    this.room = options.room;
    this.social = options.social;
    this.loadShow = options.loadShow;
    this.quality = options.quality;
    this.unwatchedEpisode = options.unwatchedEpisode;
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
    const episode = this.options.currentEpisode();
    return this.room.automatic && this.room.role === 'host' && this.room.roster.length > 1
      && !this.room.roomState?.media && !this.waiting && episode !== null && !this.missing(episode).length;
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
    const missing = this.missing(episode);
    if (missing.length) {
      this.social.notify(`${episode.title} is synced with ${this.listed(missing)}. They need to be in this room to play it.`, true);
    } else if (playing && isSameEpisode(playing, episode)) this.social.notify(`${label} is already playing.`);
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

  private dropBlockedQueue(): void {
    if (this.room.role !== 'host') return;
    for (const item of this.room.queue ?? []) {
      const missing = this.missing(item);
      if (missing.length && this.room.dequeue(item.id)) {
        this.social.notify(`${item.title} left the queue. It is synced with ${this.listed(missing)}, who is not in this room.`, true);
      }
    }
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

  synced(series: Identity): WatchMark | undefined {
    return this.marks.find((mark) => sameSeries(mark, series));
  }

  missing(series: Identity): Friend[] {
    const present = this.members;
    return (this.synced(series)?.members ?? []).filter((id) => !present.includes(id))
      .map((id) => this.social.friend(id)).filter((friend) => friend !== undefined);
  }

  private listed(people: Friend[]): string {
    return people.map((friend) => friend.name).join(', ');
  }

  names(members: string[]): string {
    return members.map((id) => this.social.friend(id)?.name).filter(Boolean).join(', ');
  }

  get members(): string[] {
    return this.room.roster.filter((person) => person.id !== this.room.selfId)
      .map((person) => friendId(person.friendCode)).filter((id) => this.social.friend(id)).sort();
  }

  badge(series: Series): string {
    return this.names(this.synced(series)?.members ?? []);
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

  async sync(series: Series, friend: Friend): Promise<void> {
    const { title, slug, imageUrl, anilistId } = series;
    if ((this.synced(series)?.members.length ?? 0) >= MAX_PARTICIPANTS - 1) {
      this.social.notify('This series is already synced with the maximum number of friends.', true);
      return;
    }
    const shared = { title, slug, imageUrl, ...(anilistId ? { anilistId } : {}) };
    if (await this.social.send(friend.code, { type: 'sync', series: shared })) this.link(shared, friendId(friend.code));
  }

  private link(series: Series, id: string): void {
    const members = [...new Set([...(this.synced(series)?.members ?? []), id])];
    this.save(markSeries(this.marks, series, members));
    if (!this.synced(series)?.members.includes(id)) {
      this.social.notify(`${series.title} could not be synced.`, true);
      return;
    }
    this.options.follow(series);
    this.social.notify(`${series.title} is now synced with ${this.names([id])}.`);
  }

  unsync(series: Series, id: string): void {
    this.save(this.marks.flatMap((mark) => sameSeries(mark, series) ? this.without(mark, id) : mark));
    this.social.notify(`${series.title} is no longer synced with ${this.names([id])}.`);
  }

  private without(mark: WatchMark, id: string): WatchMark[] {
    const members = mark.members.filter((member) => member !== id);
    return members.length ? [{ ...mark, members }] : [];
  }

  async remove(friend: Friend): Promise<void> {
    if (await this.social.remove(friend)) {
      const id = friendId(friend.code);
      this.save(this.marks.flatMap((mark) => this.without(mark, id)));
      if (!this.social.friends.length && this.room.automatic) await this.leave();
    }
  }

  record(episode: EpisodePlaybackRequest, position: number, duration: number): void {
    const media = this.room.roomState?.media;
    if (!media || media.magnet !== episode.magnet || media.episode !== episode.episode
      || !sameSeries(media, episode)) return;
    const mark = this.synced(episode);
    if (!mark || this.missing(episode).length) return;
    this.save(markSeries(this.marks, episode, mark.members, { episode: episode.episode, position, duration }));
  }

  resume(episode: Identity & { episode: string }): number {
    return sharedPosition(this.synced(episode), episode.episode) || this.options.savedPosition(episode);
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
      await this.join(status.rejoin);
    } finally {
      this.opening = false;
    }
  }

  async join(invite: string): Promise<void> {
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
    const joined = await this.room.join(invite, this.social.name);
    if (!this.attempts.isCurrent(attempt)) return;
    if (!joined) {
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
    const answer = await this.social.answer(request, accepted);
    if (!answer) return;
    if (request.type === 'sync') this.link(request.series, friendId(request.from.code));
    else if (answer.invite) await this.join(answer.invite);
    else await this.hostAfterAdding();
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
    if (invitation) {
      this.plan = {
        ...invitation,
        playback: originalPlayback,
        generation: this.room.generation,
        mediaSeq: this.room.roomState?.mediaSeq ?? 0,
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
        if (invitation && this.plan?.episode === invitation.episode) this.plan.accepted.add(friendId(friend.code));
        this.syncRoom();
      }
      return accepted;
    }));
    if (!this.attempts.isCurrent(attempt)) return;
    const refused = people.filter((_, index) => !results[index]).map((friend) => friendId(friend.code));
    const needed = invitation ? this.missing(invitation.episode).filter((friend) => refused.includes(friendId(friend.code))) : [];
    if (invitation && needed.length) {
      this.social.notify(`${invitation.episode.title} is synced with ${this.listed(needed)}, who did not join. Unsync the series to watch without them.`, true);
    }
    if (results.some(Boolean) && !needed.length) return;
    if (this.plan?.episode === invitation?.episode) this.clearPlan();
    if (created && !results.some(Boolean) && this.room.roster.length === 1 && !this.room.roomState?.media) await this.leave();
  }

  startTogether({ episode, details }: Invitation): void {
    if (this.room.role !== 'host' || !this.members.length || this.missing(episode).length) return;
    if (this.room.load(episode, this.resume(episode))) {
      this.follow(episode, details);
      this.close();
    } else {
      this.panel = 'room';
    }
  }

  async playSynced(episode: EpisodePlaybackRequest): Promise<void> {
    if (this.waiting) this.social.notify('You already have an episode invitation pending.', true);
    else await this.sendInvites(this.missing(episode), { episode });
  }

  private follow(series: Series, details?: SubsPleaseShowResponse): void {
    const mediaSeq = this.room.roomState?.mediaSeq;
    if (this.followedMediaSeq === mediaSeq) return;
    this.followedMediaSeq = mediaSeq;
    if (this.options.follow(series, details)) this.social.notify(`${series.title} was added to your library.`);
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
    this.dropBlockedQueue();
    const members = this.members;
    const media = this.room.roomState?.media;
    if (media && !this.plan && this.room.roster.length > 1) this.follow(media);
    const plan = this.plan;
    if (!plan) return;
    if (this.room.role !== 'host' || this.room.generation !== plan.generation ||
      this.room.roomState?.mediaSeq !== plan.mediaSeq || plan.playback !== this.options.playbackGeneration()) {
      this.clearPlan();
      return;
    }
    if (!members.some((id) => plan.accepted.has(id)) || this.missing(plan.episode).length) return;
    this.clearPlan();
    if (this.room.load(plan.episode, this.resume(plan.episode))) {
      this.follow(plan.episode, plan.details);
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
