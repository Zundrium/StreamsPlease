import { Generation } from '$lib/async/generation';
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
  follow: (series: Series, details?: SubsPleaseShowResponse) => void;
  showPlayer: () => Promise<void>;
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
    await this.social.init();
    if (!this.social.id) return;
    try {
      const raw: unknown = JSON.parse(window.localStorage.getItem(this.storageKey) ?? '[]');
      this.marks = parseMarks(raw, this.social.friends.map((friend) => friendId(friend.code)));
    } catch {
      this.marks = [];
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

  mark(series: Series, members: string[], details?: SubsPleaseShowResponse): void {
    if (!members.length || members.some((id) => !this.social.friend(id))) return;
    this.save(markSeries(this.marks, series, members));
    this.options.follow(series, details);
  }

  unmark(series: Series, members: string[]): void {
    if (this.tracking && sameSeries(this.tracking.series, series) && sameGroup(this.tracking.members, members)) {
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

  async host(adopt: boolean): Promise<boolean> {
    if (this.room.role !== 'solo' || this.social.connecting) return false;
    this.reset();
    if (!(await this.room.host(this.social.name))) {
      this.panel = 'room';
      return false;
    }
    const code = friendCodeFromInvite(this.room.invite);
    if (friendId(code) === this.social.id) this.social.code = code;
    if (adopt) this.options.adopt();
    return true;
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
    this.reset();
    this.accepted = watching === undefined ? null : { id: hostId, watching };
    if (!(await this.room.join(invite, this.social.name))) {
      this.accepted = null;
      this.panel = 'room';
      return;
    }
    this.close();
    this.syncRoom();
    await this.options.showPlayer();
  }

  async answer(request: SocialRequest, accepted: boolean): Promise<void> {
    const invite = await this.social.answer(request, accepted);
    if (invite && request.type === 'invitation') await this.join(invite, request.watching);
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
    const media = invitation?.episode ?? this.room.roomState?.media;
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
    this.mark(series, members, details);
  }

  syncRoom(): void {
    const ownCode = this.room.role === 'host' ? friendCodeFromInvite(this.room.invite)
      : this.room.roster.find((person) => person.id === this.room.selfId)?.friendCode;
    if (ownCode && friendId(ownCode) === this.social.id) this.social.code = ownCode;
    const media = this.room.roomState?.media;
    const members = this.members;
    if (!media || (this.tracking && !sameSeries(this.tracking.series, media))) this.tracking = null;
    const expected = this.accepted?.watching;
    if (media && this.accepted && members.includes(this.accepted.id) &&
      (!expected || (expected.title === media.title && expected.episode === media.episode))) {
      this.accepted = null;
      this.track(media, members);
    } else if (media && this.tracking && members.length > this.tracking.members.length
      && this.tracking.members.every((id) => members.includes(id))) {
      this.track(media, members);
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
    if (this.room.load(plan.episode, plan.startAt)) {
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

  reset(): void {
    this.attempts.next();
    this.clearPlan();
    this.accepted = null;
    this.tracking = null;
    this.social.resetConnection();
  }

  async leave(): Promise<void> {
    this.reset();
    await this.room.leave();
  }

  dispose(): void {
    this.reset();
    this.social.dispose();
  }
}
