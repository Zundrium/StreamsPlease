import { FRIEND_PREFIX, INVITE_PREFIX, friendId } from '$lib/social/codes';
import { parseProfile, parseSeries, parseWatching } from '$lib/social/protocol';
import type { RoomChannel } from '$lib/room/protocol';
import type {
  Friend,
  FriendProfile,
  FriendStatus,
  SocialAction,
  SocialAnswer,
  SocialRequest
} from '$lib/social/types';

const PROFILE_KEY = 'streamsplease.preview.friends.v1';
const RELAY = 'euc1-1.relay.n0.iroh.link';

function person(name: string, seed: string): Friend {
  return { name, code: FRIEND_PREFIX + seed.repeat(52).slice(0, 52) + '@' + RELAY };
}

export const PREVIEW_PEOPLE = {
  self: person('Viewer', 'p59b7s'),
  alice: person('Alice', 'b'),
  mika: person('Mika', 'u'),
  host: person('Preview host', 'd'),
  jo: person('Jo', 's')
};

export function previewInvite(friend: Friend): string {
  return INVITE_PREFIX + friend.code.slice(FRIEND_PREFIX.length) + '#' + 'f'.repeat(52);
}

function scenario(): string {
  return typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('social') ?? '';
}

function loadFriends(): Friend[] {
  try {
    const profile = parseProfile(JSON.parse(window.localStorage.getItem(PROFILE_KEY) ?? 'null'));
    if (profile?.id === friendId(PREVIEW_PEOPLE.self.code)) return profile.friends;
  } catch {
    return [PREVIEW_PEOPLE.alice, PREVIEW_PEOPLE.jo];
  }
  return scenario() === 'empty' ? [] : [PREVIEW_PEOPLE.alice, PREVIEW_PEOPLE.jo];
}

export class PreviewSocial {
  private channel: RoomChannel | null = null;
  private pending: SocialRequest | null = null;
  private friends = loadFriends();
  private active = false;
  private simulated = false;

  get simulateGuests(): boolean {
    return !this.friends.length || scenario() === 'visitors';
  }

  private profile(): FriendProfile {
    return { id: friendId(PREVIEW_PEOPLE.self.code), friends: structuredClone(this.friends) };
  }

  init(onEvent: RoomChannel): FriendProfile {
    this.channel = onEvent;
    return this.profile();
  }

  private save(): void {
    if (typeof window !== 'undefined') window.localStorage.setItem(PROFILE_KEY, JSON.stringify(this.profile()));
  }

  setActive(active: boolean): void {
    this.active = active;
    if (!active && this.pending) {
      this.channel?.onmessage({ type: 'expired', id: this.pending.id });
      this.pending = null;
    }
  }

  private incomingRequest(mode: string): SocialRequest | null {
    const id = 'x'.repeat(52);
    if (mode === 'request') return { type: 'friendRequest', id, from: PREVIEW_PEOPLE.mika };
    const from = PREVIEW_PEOPLE.alice;
    if (!this.friends.some((friend) => friend.code === from.code)) return null;
    if (mode === 'invite') {
      return { type: 'invitation', id, from, watching: { title: 'Grand Blue S3', episode: '03' } };
    }
    if (mode === 'sync') {
      return { type: 'sync', id, from, series: { title: 'Sintel', slug: 'sintel', imageUrl: '' } };
    }
    return null;
  }

  private simulateRequest(): void {
    const request = this.incomingRequest(scenario());
    if (!request) return;
    this.simulated = true;
    this.pending = request;
    setTimeout(() => {
      if (this.pending === request) this.channel?.onmessage(request);
    }, 500);
  }

  online(): string {
    if (scenario() === 'offline') throw new Error('No relay answered. Check your internet connection and try again.');
    this.active = true;
    if (!this.simulated && this.channel) this.simulateRequest();
    return PREVIEW_PEOPLE.self.code;
  }

  private addFriend(person: Friend): void {
    this.friends.push(person);
    this.save();
  }

  private resolveContact(code: string, action: SocialAction): Friend | null {
    if (!this.active) throw new Error('Go online in Friends or open a room first.');
    const id = friendId(code);
    if (!id || id === friendId(PREVIEW_PEOPLE.self.code)) throw new Error('Use someone else’s friend code.');
    const friend = this.friends.find((item) => friendId(item.code) === id);
    if (action.type !== 'add' && !friend) throw new Error('Add this person as a friend first.');
    if (code === PREVIEW_PEOPLE.jo.code) throw new Error('Jo is unavailable.');
    if (action.type !== 'status' && scenario() === 'decline') return null;
    const known = Object.values(PREVIEW_PEOPLE).find((candidate) => friendId(candidate.code) === id);
    const person = friend ?? { code, name: known?.name ?? 'Viewer-' + id.slice(0, 6) };
    if (action.type === 'add' && !friend) this.addFriend(person);
    return person;
  }

  contact(code: string, action: SocialAction, invite: (person: Friend) => void): FriendStatus | null {
    const person = this.resolveContact(code, action);
    if (!person) return null;
    if (action.type === 'invite') {
      if (action.watching && !parseWatching(action.watching)) throw new Error('Invalid shared activity.');
      invite(person);
    }
    if (action.type === 'sync' && !parseSeries(action.series)) throw new Error('This series cannot be synced.');
    const sharing = action.type === 'status' && person.code === PREVIEW_PEOPLE.alice.code;
    return {
      person, watching: sharing ? { title: 'Grand Blue S3', episode: '03' } : null,
      rejoin: sharing && scenario() !== 'locked' ? previewInvite(person) : null
    };
  }

  answer(id: string, accepted: boolean): SocialAnswer {
    const request = this.pending;
    if (!request || id !== request.id) throw new Error('This request has expired.');
    this.pending = null;
    if (!accepted) return { friend: null, invite: null };
    if (request.type === 'friendRequest' && !this.friends.some((friend) => friend.code === request.from.code)) {
      this.addFriend(request.from);
    }
    return { friend: request.from, invite: request.type === 'invitation' ? previewInvite(request.from) : null };
  }

  remove(code: string): void {
    this.friends = this.friends.filter((friend) => friendId(friend.code) !== friendId(code));
    this.save();
  }
}
