import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { BackendArgs, BackendCall } from '$lib/backend/command-contract';
import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import type { ShowDetails } from '$lib/catalog/types';
import type { RoomChannel } from '$lib/room/protocol';
import { RoomSession } from '$lib/room/session.svelte';
import { BackendRoomTransport } from '$lib/room/transport';
import { friendId } from '$lib/social/codes';
import { SocialSession } from '$lib/social/session.svelte';
import { WatchTogether } from '$lib/social/together.svelte';
import type { Friend, FriendStatus, SocialAnswer, SocialRequest } from '$lib/social/types';
import { FakePlayer, FakeStorage, FakeTime, localPlayback, media, openChannel, settle } from '../room/room-fakes.ts';

export const { self, alice, mika, jo } = PREVIEW_PEOPLE;
export const selfId = friendId(self.code);
export const aliceId = friendId(alice.code);
export const mikaId = friendId(mika.code);
export const episodeInvitation = {
  type: 'invitation', id: selfId, from: alice, watching: { title: 'Sintel', episode: '01' }
} satisfies SocialRequest;

export type Session = Awaited<ReturnType<typeof setup>>;

const details: ShowDetails = {
  title: 'Sintel', slug: 'sintel', metadata_id: 7, image_url: '', synopsis: '', episode: {}, batch: {}
};
export const invitation = { episode: media(), details };

export function status(person: Friend): FriendStatus {
  return { person, watching: null, rejoin: null };
}

type Options = { friends?: Friend[]; startOnline?: boolean; failHost?: boolean; active?: boolean };
type CallArgs = BackendArgs<'social_update'> & BackendArgs<'social_contact'> & BackendArgs<'room_join'>;

class SocialFixture {
  readonly time = new FakeTime();
  readonly player = new FakePlayer(this.time);
  readonly values = new FakeStorage();
  readonly calls: string[] = [];
  readonly joins: string[] = [];
  readonly updates: BackendArgs<'social_update'>[] = [];
  readonly followed: string[] = [];
  readonly played: string[] = [];
  readonly channel: RoomChannel = { onmessage: () => undefined };
  readonly social: SocialSession;
  readonly room: RoomSession;
  readonly together: WatchTogether;
  private readonly rooms: RoomChannel[] = [];
  private readonly deferred = new Map<string, (result: FriendStatus | null) => void>();
  private readonly friends: Friend[];
  private generation = 0;
  private answer: SocialAnswer = { friend: alice, invite: previewInvite(alice) };
  private failJoin = false;
  private failHost: boolean;
  private ended = false;
  private active?: boolean;

  constructor(options: Options) {
    this.friends = options.friends ?? [alice, mika];
    this.active = options.active;
    this.failHost = options.failHost ?? false;
    this.values.set('streamsplease.settings.v1', JSON.stringify({ startOnline: options.startOnline }));
    this.social = new SocialSession({ call: this.call, channel: () => this.channel });
    this.room = this.createRoom();
    this.together = new WatchTogether({
      room: this.room, social: this.social, quality: () => '1080', loadShow: async () => details,
      follow: (series) => this.follow(series.title),
      ...this.playback()
    });
  }

  private readonly call = (async (command: string, args: CallArgs) => {
    this.calls.push(command);
    switch (command) {
      case 'social_profile': return { id: friendId(self.code), friends: this.friends };
      case 'social_update': this.updates.push(args); return;
      case 'social_online': return self.code;
      case 'social_contact': return new Promise<FriendStatus | null>((resolve) => this.deferred.set(args.code, resolve));
      case 'social_answer': return this.answer;
      case 'room_host': return this.hostRoom();
      case 'room_join': return this.joinRoom(args.invite);
    }
  }) as BackendCall;

  private hostRoom() {
    if (this.failHost) throw new Error('No relay answered.');
    return { invite: previewInvite(self) };
  }

  private joinRoom(invite: string) {
    this.joins.push(invite);
    if (this.failJoin) throw new Error('Locked');
    return { selfId: 1, hostName: alice.name };
  }

  private createRoom() {
    return new RoomSession({
      port: this.player, now: this.time.read, setTimer: this.time.setTimer,
      createTransport: (onEvent, onError) => new BackendRoomTransport({
        call: this.call, onEvent, onError, createChannel: () => openChannel(this.rooms)
      })
    });
  }

  private follow(title: string) {
    if (this.followed.includes(title)) return false;
    this.followed.push(title);
    return true;
  }

  private playback() {
    const currentEpisode = () => this.active === undefined ? null : media();
    return {
      playbackGeneration: () => this.generation,
      savedPosition: () => 12,
      unwatchedEpisode: () => undefined,
      showPlayer: async () => undefined,
      currentEpisode,
      occupiedBy: () => this.ended ? null : this.room.roomState?.media ?? currentEpisode(),
      play: async ({ episode }: { episode: string }) => { this.played.push(episode); },
      stop: async () => { this.played.push('stop'); },
      adopt: () => this.adopt()
    };
  }

  private adopt() {
    if (this.active === undefined) return;
    const local = localPlayback({ paused: !this.active, position: 58, sampledAt: this.time.now });
    this.room.adopt(media(), local, 1);
  }

  readonly reply = (friend: Friend, value: FriendStatus | null = status(friend)) => {
    const resolve = this.deferred.get(friend.code);
    assert.ok(resolve);
    this.deferred.delete(friend.code);
    resolve(value);
  };

  readonly emit = (value: unknown) => {
    this.rooms.at(-1)?.onmessage(value);
    this.together.syncRoom();
  };

  readonly join = (friend: Friend, guestId = 1) => {
    this.emit({ type: 'peerJoined', id: guestId, person: guestId, name: friend.name, friendCode: friend.code });
  };

  readonly sync = async (friend: Friend) => {
    const syncing = this.together.series.sync(media(), friend);
    await settle();
    this.reply(friend);
    await syncing;
  };

  readonly allowHost = () => { this.failHost = false; };
  readonly endPlayback = () => { this.ended = true; };
  readonly setActive = (watching: boolean) => { this.active = watching; };
  readonly friendAnswer = () => { this.answer = { friend: alice, invite: null }; };
  readonly replacePlayback = () => { this.generation++; };
  readonly wrongRoom = () => { this.answer = { friend: alice, invite: previewInvite(mika) }; };
  readonly rejectJoin = () => { this.failJoin = true; };

  dispose() {
    this.together.dispose();
    this.room.dispose();
    this.values.dispose();
  }
}

export async function setup(t: TestContext, options: Options = {}) {
  const fixture = new SocialFixture(options);
  t.after(() => fixture.dispose());
  await fixture.together.init();
  return fixture;
}

export function showAliceRoster({ social, emit }: Session) {
  const base = { phase: 'idle', progress: null, confirmed: false, blocking: false };
  emit({ type: 'roster', participants: [
    { ...base, id: 0, name: alice.name, host: true, friendCode: alice.code },
    { ...base, id: 1, name: social.name, host: false, friendCode: self.code }
  ] });
}
