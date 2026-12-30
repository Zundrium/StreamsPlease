import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import { demoModules, TV_CODE } from '$lib/backend/preview/devices';
import { previewCompare, previewStop, scenario } from '$lib/backend/preview/nearby';
import type { Friend } from '$lib/social/types';
import { localNow } from '$lib/room/clock';
import { friendCodeFromInvite } from '$lib/social/codes';
import { WatchQueue } from '$lib/room/queue';
import {
  READY_SETTLE_MS,
  START_LEAD_MS,
  cleanDisplayName,
  type GuestStatus,
  type Participant,
  type RoomChannel,
  type RoomEvent,
  type RoomMedia,
  type RoomOutbound,
  type RoomRoute,
  type RoomState,
  type SetTimer
} from '$lib/room/protocol';
import type { RoomHostResult, RoomJoinResult } from '$lib/room/results';

const PREVIEW_INVITE = previewInvite(PREVIEW_PEOPLE.self);
const SELF_ID = 1;
const LOADING_STEPS = [0.2, 0.6, 0.9];
const PLAY_FOR_MS = 20_000;
const PAUSE_FOR_MS = 3_000;
const SEEK_BY_SECONDS = 60;
const LOOP_AFTER_SECONDS = 600;
const CONFIRM_AFTER_MS = 1_500;
const ENQUEUE_AFTER_MS = 4_000;

type PreviewGuest = {
  id: number;
  name: string;
  friendCode: string;
  route: RoomRoute;
  joinsAfterMs: number;
  loadStepMs: number;
  seekStepMs: number;
};

const PREVIEW_GUESTS: PreviewGuest[] = [
  { id: 1, name: 'Alice', friendCode: PREVIEW_PEOPLE.alice.code, route: 'direct', joinsAfterMs: 600, loadStepMs: 400, seekStepMs: 400 },
  { id: 2, name: 'Mika', friendCode: PREVIEW_PEOPLE.mika.code, route: 'relay', joinsAfterMs: 1_400, loadStepMs: 2_500, seekStepMs: 700 }
];

type Role = 'solo' | 'host' | 'guest';

const defaultSetTimer: SetTimer = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

export class PreviewRoom {
  private readonly media: RoomMedia;
  private readonly now: () => number;
  private readonly setTimer: SetTimer;
  private readonly timers = new Set<() => void>();
  private role: Role = 'solo';
  private channel: RoomChannel | null = null;
  private guests = new Map<number, PreviewGuest>();
  private state: RoomState | null = null;
  private selfName = '';
  private invited = false;
  private locked = false;
  private nextGuest = 3;
  private hostFriend = PREVIEW_PEOPLE.host;
  private selfStatus: GuestStatus | null = null;
  private queue = new WatchQueue();
  private cancelTv: (() => void) | null = null;
  private remote = false;

  constructor(media: RoomMedia, now: () => number = localNow, setTimer: SetTimer = defaultSetTimer) {
    this.media = media;
    this.now = now;
    this.setTimer = setTimer;
  }

  host({ onEvent }: { name: string; onEvent: RoomChannel }, simulateGuests = true): RoomHostResult {
    this.reset('host', onEvent);
    if (simulateGuests) {
      for (const guest of PREVIEW_GUESTS) this.later(guest.joinsAfterMs, () => { if (!this.invited) this.guestJoins(guest); });
      this.later(ENQUEUE_AFTER_MS, () => {
        if (this.guests.has(1)) this.emit({ type: 'peerEnqueue', id: 1, media: { ...this.media, episode: '02' } });
      });
    }
    return { invite: PREVIEW_INVITE };
  }

  inviteFriend(person: Friend): void {
    if (this.role !== 'host') throw new Error('Only the host can invite friends.');
    this.invited = true;
    if ([...this.guests.values()].some((guest) => guest.friendCode === person.code)) return;
    const guest = { ...PREVIEW_GUESTS[0], id: this.nextGuest++, name: person.name, friendCode: person.code };
    this.later(550, () => this.guestJoins(guest));
  }

  join({ invite, name, onEvent }: { invite: string; name: string; onEvent: RoomChannel }): RoomJoinResult {
    if (!friendCodeFromInvite(invite.trim())) throw new Error('This is not a StreamsPlease invite code.');
    this.reset('guest', onEvent);
    this.selfName = cleanDisplayName(name);
    this.hostFriend = invite === previewInvite(PREVIEW_PEOPLE.alice) ? PREVIEW_PEOPLE.alice : PREVIEW_PEOPLE.host;
    this.state = this.initialState();
    this.emit({ type: 'link', status: 'connected' });
    this.emit({ type: 'route', id: 0, route: 'direct' });
    this.emit({ type: 'state', state: this.state });
    this.emitRoster();
    this.queue.add({ ...this.media, episode: '02' }, 0, this.hostFriend.name);
    this.emit({ type: 'queue', items: this.queue.items });
    return { selfId: SELF_ID, hostName: this.hostFriend.name };
  }

  private initialState(): RoomState {
    return {
      seq: 1,
      epoch: 1,
      mediaSeq: 1,
      media: this.media,
      stage: 'preparing',
      playing: false,
      wantsPlay: true,
      position: 0,
      hostTime: this.now(),
      speed: 1
    };
  }

  receiveTv({ onCode, onEvent, onNearby }: { onCode: RoomChannel; onEvent: RoomChannel; onNearby?: RoomChannel }): Promise<RoomJoinResult> {
    this.showOffer(onCode, onNearby);
    return new Promise((resolve, reject) => {
      this.cancelTv = () => {
        previewStop('tv');
        reject(new Error('The TV connection was cancelled.'));
      };
      const join = () => {
        this.cancelTv = null;
        onCode.onmessage(null);
        resolve(this.join({ invite: previewInvite(PREVIEW_PEOPLE.host), name: 'Viewer', onEvent }));
      };
      this.waitForTv(onNearby, join, reject);
    });
  }

  private showOffer(onCode: RoomChannel, onNearby?: RoomChannel) {
    this.leave();
    if (scenario('tv') !== 'local') onCode.onmessage({ code: TV_CODE, modules: demoModules(), expiresIn: 300 });
    if (scenario('nearby') === 'blocked') return onNearby?.onmessage({ type: 'unavailable' });
    onNearby?.onmessage({ type: 'visible', name: 'Android TV · J7PQ' });
  }

  private waitForTv(channel: RoomChannel | undefined, join: () => void, reject: (error: Error) => void) {
    this.later(300_000, () => reject(new Error('This code expired. Show a new code to try again.')));
    if (scenario('tv') === 'watch') this.later(700, join);
    if (scenario('tv') !== 'pair' || !channel || scenario('nearby') === 'blocked') return;
    this.later(700, async () => {
      if (await previewCompare('tv', channel, 'Windows PC')) join();
    });
  }

  sendNearby(): string | null {
    const pass = this.sendTv(TV_CODE);
    return this.role === 'host' ? null : pass;
  }

  sendTv(code: string): string {
    if (this.role === 'solo') throw new Error('You are not in a room.');
    if (code !== TV_CODE) throw new Error('Scan the QR code StreamsPlease shows on your TV.');
    if (this.role === 'host') {
      if (!this.remote) this.guestJoins({ ...PREVIEW_GUESTS[0], id: this.nextGuest++, name: 'TV' }, 0);
      this.remote = true;
      return PREVIEW_INVITE;
    }
    this.remote = true;
    return previewInvite(this.hostFriend);
  }

  send({ message }: { message: RoomOutbound }): void {
    if (this.role === 'solo') throw new Error('You are not in a room.');
    if (this.role === 'host') this.hostSent(message);
    else this.guestSent(message);
  }

  remove({ id }: { id: number }): void {
    if (this.role !== 'host') throw new Error('Only the host can do this.');
    if (!this.guests.delete(id)) throw new Error('That guest is no longer in the room.');
    this.emit({ type: 'peerLeft', id, reason: 'removed' });
  }

  lock({ locked }: { locked: boolean }): void {
    if (this.role !== 'host') throw new Error('Only the host can do this.');
    this.locked = locked;
  }

  leave(): void {
    this.reset('solo', null);
  }

  private reset(role: Role, channel: RoomChannel | null): void {
    this.cancelTv?.();
    this.cancelTv = null;
    this.remote = false;
    for (const cancel of this.timers) cancel();
    this.timers.clear();
    this.invited = false;
    this.locked = false;
    this.role = role;
    this.channel = channel;
    this.guests = new Map();
    this.state = null;
    this.selfStatus = null;
    this.queue = new WatchQueue();
  }

  private later(ms: number, run: () => void): void {
    const cancel = this.setTimer(() => {
      this.timers.delete(cancel);
      run();
    }, ms);
    this.timers.add(cancel);
  }

  private emit(event: RoomEvent, afterMs = 0): void {
    const channel = this.channel;
    this.later(afterMs, () => channel?.onmessage(event));
  }

  private hostSent(message: RoomOutbound): void {
    if (message.type !== 'state') return;
    const previous = this.state;
    this.state = message.state;
    if (message.state.stage === 'check' && previous?.stage !== 'check') this.guestsConfirm(message.state.epoch);
    if (previous?.epoch === message.state.epoch && previous.mediaSeq === message.state.mediaSeq) return;
    const stepMs = (guest: PreviewGuest) =>
      previous?.mediaSeq === message.state.mediaSeq ? guest.seekStepMs : guest.loadStepMs;
    for (const guest of this.guests.values()) this.guestLoads(guest, message.state, stepMs(guest));
  }

  private guestsConfirm(epoch: number): void {
    [...this.guests.keys()].forEach((id, index) => this.later((index + 1) * CONFIRM_AFTER_MS, () => {
      if (this.state?.epoch !== epoch || !this.guests.has(id)) return;
      this.channel?.onmessage({
        type: 'peerStatus', id, status: { epoch, phase: 'ready', progress: null, confirmed: true }
      });
    }));
  }

  private guestJoins(guest: PreviewGuest, person = guest.id): void {
    if (this.locked && person !== 0) return;
    this.guests.set(guest.id, guest);
    const event = { type: 'peerJoined' as const, id: guest.id, person, name: guest.name };
    if (person === 0) this.channel?.onmessage(event);
    else this.emit({ ...event, friendCode: guest.friendCode });
    this.emit({ type: 'route', id: guest.id, route: guest.route });
    if (this.state) this.guestLoads(guest, this.state, guest.loadStepMs);
  }

  private guestLoads(guest: PreviewGuest, state: RoomState, stepMs: number): void {
    const { epoch } = state;
    const report = (afterMs: number, status: GuestStatus) =>
      this.later(afterMs, () => {
        if (this.state?.epoch !== epoch || !this.guests.has(guest.id)) return;
        this.channel?.onmessage({ type: 'peerStatus', id: guest.id, status });
      });
    if (!state.media) {
      report(0, { epoch, phase: 'idle', progress: null, confirmed: false });
      return;
    }
    LOADING_STEPS.forEach((progress, step) => report(step * stepMs, { epoch, phase: 'loading', progress, confirmed: false }));
    report(LOADING_STEPS.length * stepMs, { epoch, phase: 'ready', progress: null, confirmed: false });
  }

  private guestSent(message: RoomOutbound): void {
    if (message.type === 'ping') {
      this.emit({ type: 'pong', pingId: message.pingId, sentAt: message.sentAt, hostTime: this.now() });
    } else if (message.type === 'playback') {
      this.requestPlayback(message.playing);
    } else if (message.type === 'enqueue' || message.type === 'dequeue') {
      if (message.type === 'enqueue') this.queue.add(message.media, SELF_ID, this.selfName);
      else this.queue.remove(message.item, SELF_ID);
      this.emit({ type: 'queue', items: this.queue.items });
    } else if (message.type === 'status') {
      this.updateGuestStatus(message.status);
    }
  }

  private requestPlayback(wantsPlay: boolean): void {
    if (this.state) this.broadcast({
      playing: false, wantsPlay, position: this.livePosition(this.state), hostTime: this.now()
    });
    this.hostPlays();
  }

  private updateGuestStatus(status: GuestStatus): void {
    if (this.remote && status.phase === 'away') status = { ...status, phase: 'ready' };
    else this.remote = false;
    const wasReady = this.selfIsReady();
    this.selfStatus = status;
    this.emitRoster();
    if (!wasReady && this.selfIsReady() && !this.state?.playing) {
      this.later(READY_SETTLE_MS, () => this.hostPlays());
    } else if (status.phase === 'loading' && this.state?.playing) {
      this.hostHolds(this.state);
    }
  }

  private selfIsReady(): boolean {
    return this.selfStatus?.phase === 'ready' && this.selfStatus.epoch === this.state?.epoch;
  }

  private hostParticipant(): Participant {
    return {
      id: 0,
      name: this.hostFriend.name,
      friendCode: this.hostFriend.code,
      host: true,
      phase: 'ready',
      progress: null,
      confirmed: false,
      blocking: false
    };
  }

  private selfParticipant(): Participant {
    const phase = this.selfStatus?.phase ?? 'loading';
    return {
      id: SELF_ID,
      name: this.selfName,
      friendCode: PREVIEW_PEOPLE.self.code,
      host: false,
      phase,
      progress: this.selfStatus?.progress ?? null,
      confirmed: this.selfStatus?.confirmed ?? false,
      blocking: phase === 'loading' || (phase === 'ready' && !this.selfIsReady())
    };
  }

  private emitRoster(): void {
    this.emit({ type: 'roster', participants: [this.hostParticipant(), this.selfParticipant()] });
  }

  private broadcast(patch: Partial<RoomState>): RoomState | null {
    if (!this.state) return null;
    this.state = { ...this.state, ...patch, seq: this.state.seq + 1 };
    this.emit({ type: 'state', state: this.state });
    return this.state;
  }

  private livePosition(state: RoomState): number {
    if (!state.playing) return state.position;
    const elapsed = Math.max(0, this.now() - state.hostTime) / 1_000;
    return state.position + elapsed * state.speed;
  }

  private hostPlays(): void {
    if (!this.state?.wantsPlay || this.state.playing || !this.selfIsReady()) return;
    const playing = this.broadcast({ stage: 'started', playing: true, hostTime: this.now() + START_LEAD_MS });
    this.later(PLAY_FOR_MS, () => this.hostPauses(playing));
  }

  private hostHolds(playing: RoomState): void {
    this.broadcast({ playing: false, position: this.livePosition(playing), hostTime: this.now() });
  }

  private hostPauses(playing: RoomState | null): void {
    if (!this.state || this.state !== playing) return;
    const paused = this.broadcast({
      playing: false,
      wantsPlay: false,
      position: this.livePosition(this.state),
      hostTime: this.now()
    });
    this.later(PAUSE_FOR_MS, () => this.hostSeeks(paused));
  }

  private hostSeeks(paused: RoomState | null): void {
    if (!this.state || this.state !== paused) return;
    const target = paused.position + SEEK_BY_SECONDS;
    this.broadcast({
      epoch: paused.epoch + 1,
      wantsPlay: true,
      position: target > LOOP_AFTER_SECONDS ? 0 : target,
      hostTime: this.now()
    });
    this.emitRoster();
  }
}
