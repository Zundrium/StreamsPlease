import { Generation } from '$lib/async/generation';
import { SerialQueue } from '$lib/async/serial-queue';
import type { BackendCall } from '$lib/backend/invoke';
import { isRecord } from '$lib/shared/guards';
import { errorMessage } from '$lib/shared/errors';
import { cleanDisplayName, type RoomChannel } from '$lib/room/protocol';
import { loadSettings, saveSettings } from '$lib/settings/preferences';
import { friendId, isDeviceId } from '$lib/social/codes';
import { parseAccepted, parseFriend, parseProfile, parseSocialEvent, parseStatus, parseWatching } from '$lib/social/protocol';
import type { Friend, FriendProfile, FriendStatus, SocialAction, SocialAnswer, SocialRequest, Watching } from '$lib/social/types';

type Options = {
  call: BackendCall;
  channel: () => RoomChannel;
  alias?: () => { name: string; rename: (name: string) => void } | undefined;
};

type Presence = Omit<FriendStatus, 'person'> | null;
type Notice = { text: string; error: boolean };

type ContactAction = Exclude<SocialAction, { type: 'status' }>;
type Contact = {
  code: string;
  id: string;
  action: ContactAction;
  friend?: Friend;
  quiet: boolean;
  generation: number;
  started: number;
};

type WaitingFriends = { friends: Friend[]; asked: string[] };

const UNREACHABLE_WITHIN = 20_000;
const WAITING_KEY = 'streamsplease.waiting-friends.v1.';

function loadWaiting(id: string): WaitingFriends | null {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(WAITING_KEY + id) ?? 'null');
    if (!isRecord(saved) || !Array.isArray(saved.friends) || !Array.isArray(saved.asked)) return null;
    const friends = saved.friends.map(parseFriend);
    if (!friends.every((friend) => friend !== null)) return null;
    return { friends, asked: saved.asked.filter(isDeviceId) };
  } catch {
    return null;
  }
}

function saveWaiting(id: string, waiting: WaitingFriends): boolean {
  try {
    window.localStorage.setItem(WAITING_KEY + id, JSON.stringify(waiting));
    return true;
  } catch {
    return false;
  }
}

export class SocialSession {
  id = $state('');
  displayName = $state(loadSettings().roomDisplayName ?? '');
  startOnline = $state(loadSettings().startOnline !== false);
  shareActivity = $state(loadSettings().shareActivity === true);
  code = $state('');
  friends = $state.raw<Friend[]>([]);
  private byId = $derived(new Map(this.friends.map((friend) => [friendId(friend.code), friend])));
  private synced = $state.raw<Friend[]>([]);
  private asked = $state.raw<string[]>([]);
  private leaving = $state.raw<string[]>([]);
  private restored = $state(false);
  waiting = $derived(this.synced.filter(({ code }) => friendId(code) !== this.id && !this.byId.has(friendId(code))));
  unasked = $derived(this.waiting.filter(({ code }) => !this.asked.includes(friendId(code))));
  shared = $derived(this.restored
    ? [...this.friends, ...this.synced.filter(({ code }) => !this.byId.has(friendId(code)))]
      .filter(({ code }) => !this.leaving.includes(friendId(code)))
    : undefined);
  requests = $state.raw<SocialRequest[]>([]);
  presence = $state.raw<Record<string, Presence>>({});
  pending = $state.raw<Record<string, SocialAction['type']>>({});
  notice = $state<Notice | null>(null);
  connecting = $state(false);
  responding = $state(false);
  profileError = $state('');
  private readonly call: BackendCall;
  private readonly alias: Options['alias'];
  private readonly channel: RoomChannel;
  private readonly network = new Generation();
  private readonly updates = new SerialQueue();
  private currentActivity = '';
  private disposed = false;

  constructor(options: Options) {
    this.call = options.call;
    this.alias = options.alias;
    this.channel = options.channel();
    this.channel.onmessage = (value) => this.receive(value);
  }

  get name(): string {
    const alias = this.alias?.();
    return alias ? cleanDisplayName(alias.name) : this.displayName;
  }

  set name(name: string) {
    this.displayName = name;
  }

  async init(): Promise<void> {
    if (this.disposed) return;
    this.profileError = '';
    try {
      const profile = parseProfile(await this.call('social_profile', { name: this.name, onEvent: this.channel }));
      if (this.disposed) return;
      if (!profile) throw new Error('Your friends profile could not be read.');
      this.restore(profile);
    } catch (reason) {
      this.profileError = errorMessage(reason);
    }
  }

  private restore(profile: FriendProfile): void {
    const saved = loadWaiting(profile.id);
    this.id = profile.id;
    this.friends = profile.friends;
    this.synced = saved?.friends ?? [];
    this.asked = saved?.asked ?? [];
    this.restored = Boolean(saved);
    if (!this.displayName) this.setDisplayName('Viewer-' + this.id.slice(0, 6));
  }

  rename(name: string): void {
    const alias = this.alias?.();
    if (alias) alias.rename(name);
    else this.setDisplayName(name);
  }

  setDisplayName(name: string): void {
    this.displayName = cleanDisplayName(name);
    saveSettings({ roomDisplayName: this.displayName });
  }

  setSharing(share: boolean): void {
    this.shareActivity = share;
    saveSettings({ shareActivity: share });
  }

  setStartOnline(enabled: boolean): void {
    this.startOnline = enabled;
    saveSettings({ startOnline: enabled });
  }

  publish(name: string, watching: Watching | null): void {
    if (!this.id || this.disposed) return;
    const activity = this.shareActivity && this.code ? parseWatching(watching) : null;
    const key = JSON.stringify([name, activity]);
    if (key === this.currentActivity) return;
    this.currentActivity = key;
    void this.updates.run(() => this.updateActivity(key, name, activity));
  }

  private async updateActivity(key: string, name: string, watching: Watching | null): Promise<void> {
    if (this.disposed || key !== this.currentActivity) return;
    try {
      await this.call('social_update', { name, watching });
    } catch (reason) {
      this.currentActivity = '';
      this.notify(errorMessage(reason), true);
    }
  }

  async goOnline(): Promise<boolean> {
    if (!this.id || this.connecting || this.disposed) return false;
    if (this.code) return true;
    const generation = this.network.current;
    this.connecting = true;
    try {
      return await this.connect(generation);
    } catch (reason) {
      if (this.network.isCurrent(generation)) this.notify(errorMessage(reason), true);
      return false;
    } finally {
      if (this.network.isCurrent(generation)) this.connecting = false;
    }
  }

  private async connect(generation: number): Promise<boolean> {
    await this.updates.run(async () => undefined);
    if (!this.network.isCurrent(generation)) return false;
    const code = await this.call('social_online');
    if (!this.network.isCurrent(generation)) return false;
    if (friendId(code) !== this.id) throw new Error('Your friend code could not be verified.');
    this.code = code;
    return true;
  }

  resetConnection(): void {
    this.network.next();
    this.code = '';
    this.connecting = false;
    this.requests = [];
    this.pending = {};
    this.presence = {};
  }

  dispose(): void {
    this.disposed = true;
    this.resetConnection();
    this.channel.onmessage = () => undefined;
  }

  notify(text: string, error = false): void {
    if (!this.disposed) this.notice = { text, error };
  }

  friend(id: string): Friend | undefined {
    return this.byId.get(id);
  }

  private keepWaiting(friends: Friend[], asked: string[]): boolean {
    const ids = new Set(friends.map((friend) => friendId(friend.code)));
    const kept = asked.filter((id) => ids.has(id));
    if (!saveWaiting(this.id, { friends, asked: kept })) return false;
    this.synced = friends;
    this.asked = kept;
    return true;
  }

  applyShared(shared: Friend[]): Friend[] {
    const ids = new Set(shared.map((friend) => friendId(friend.code)));
    const waiting = shared.filter((friend) => !this.friend(friendId(friend.code)));
    if ((!this.restored || JSON.stringify(waiting) !== JSON.stringify(this.synced)) && !this.keepWaiting(waiting, this.asked)) {
      throw new Error('Cannot save the synced friends on this device.');
    }
    const removed = this.restored ? this.friends.filter((friend) => {
      const id = friendId(friend.code);
      return !ids.has(id) && !this.leaving.includes(id);
    }) : [];
    this.restored = true;
    return removed;
  }

  dismiss(person: Friend): void {
    const id = friendId(person.code);
    if (!this.keepWaiting(this.synced.filter((friend) => friendId(friend.code) !== id), this.asked)) {
      this.notify('The friend could not be removed on this device.', true);
    }
  }

  private settle(id: string): void {
    if (this.synced.some((friend) => friendId(friend.code) === id)) this.keepWaiting(this.synced, [...new Set([...this.asked, id])]);
  }

  async askWaiting(isActive: () => boolean): Promise<boolean> {
    let added = false;
    await this.contactEach(this.unasked, isActive, async (person) => {
      if (await this.send(person.code, { type: 'add' }, true)) added = true;
    });
    return added;
  }

  private remember(person: Friend, status?: FriendStatus): void {
    const id = friendId(person.code);
    if (this.synced.some((friend) => friendId(friend.code) === id)) {
      this.keepWaiting(this.synced.filter((friend) => friendId(friend.code) !== id), this.asked);
    }
    const previous = this.friend(id);
    if (!previous) this.friends = [...this.friends, person];
    else if (previous.name !== person.name || previous.code !== person.code) {
      this.friends = this.friends.map((friend) => friend === previous ? person : friend);
    }
    this.presence = { ...this.presence, [id]: { watching: status?.watching ?? null, rejoin: status?.rejoin ?? null } };
  }

  async checkFriend(person: Friend, isActive: () => boolean): Promise<FriendStatus | null | undefined> {
    const id = friendId(person.code);
    if (!this.code || !this.friend(id) || this.disposed) return;
    const generation = this.network.current;
    const value = await this.call('social_contact', { code: person.code, action: { type: 'status' } }).catch(() => null);
    if (!isActive() || !this.network.isCurrent(generation) || !this.friend(id)) return;
    const status = parseStatus(value, id);
    if (status) this.remember(status.person, status);
    else this.presence = { ...this.presence, [id]: null };
    return status;
  }

  async refresh(isActive: () => boolean): Promise<void> {
    await this.contactEach(this.friends, isActive, (person, current) => this.checkFriend(person, current));
  }

  private async contactEach(
    people: Friend[], isActive: () => boolean, contact: (person: Friend, current: () => boolean) => Promise<unknown>
  ): Promise<void> {
    const generation = this.network.current;
    const queue = [...people];
    const current = () => isActive() && this.network.isCurrent(generation) && Boolean(this.code);
    const worker = async () => {
      while (current() && queue.length) {
        const person = queue.shift();
        if (!person) break;
        await contact(person, current);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  }

  async remove(person: Friend): Promise<boolean> {
    const id = friendId(person.code);
    this.leaving = [...this.leaving, id];
    try {
      await this.call('social_remove', { code: person.code });
      this.forget(id);
      this.notify(person.name + ' was removed from your friends.');
      return true;
    } catch (reason) {
      this.notify(errorMessage(reason), true);
      return false;
    } finally {
      this.leaving = this.leaving.filter((item) => item !== id);
    }
  }

  private forget(id: string): void {
    const { [id]: _removed, ...others } = this.presence;
    this.presence = others;
    this.friends = this.friends.filter((friend) => friendId(friend.code) !== id);
    this.requests = this.requests.filter((request) => friendId(request.from.code) !== id);
  }

  async send(code: string, action: ContactAction, quiet = false): Promise<boolean> {
    const id = friendId(code);
    if (!id || id === this.id) {
      this.notify(id ? 'This is your own friend code.' : 'Enter a complete friend code starting with spfriend1:.', true);
      return false;
    }
    const friend = this.friend(id);
    if (this.pending[id] || (action.type !== 'add' && !friend) || this.disposed) return false;
    if (!this.code && !(await this.goOnline())) return false;
    const generation = this.network.current;
    this.pending = { ...this.pending, [id]: action.type };
    return this.contact({ id, code, action, friend, generation, quiet, started: Date.now() });
  }

  private async contact(contact: Contact): Promise<boolean> {
    const { id, generation, code, action } = contact;
    if (!contact.quiet) this.notify(waitingMessage(contact));
    try {
      const reply = await this.call('social_contact', { code, action });
      if (!this.network.isCurrent(generation) || (action.type !== 'add' && !this.friend(id))) return false;
      return this.handleReply(contact, reply);
    } catch (reason) {
      if (this.network.isCurrent(generation)) this.contactFailed(contact, reason);
      return false;
    } finally {
      if (this.network.isCurrent(generation)) this.clearPending(id);
    }
  }

  private handleReply(contact: Contact, reply: unknown): boolean {
    const { id, action } = contact;
    if (reply === null) {
      if (action.type === 'add') this.settle(id);
      if (!contact.quiet) this.notify(declinedMessage(contact));
      return false;
    }
    const status = parseStatus(reply, id);
    if (!status) throw new Error('The reply could not be verified.');
    this.remember(status.person, status);
    this.notify(acceptedMessage(action, status.person.name));
    return true;
  }

  private contactFailed(contact: Contact, reason: unknown): void {
    // An offline device fails within seconds. A later failure means the request was shown and left unanswered.
    if (contact.action.type === 'add' && Date.now() - contact.started > UNREACHABLE_WITHIN) this.settle(contact.id);
    if (!contact.quiet) this.notify(errorMessage(reason), true);
  }

  private clearPending(id: string): void {
    const { [id]: _done, ...pending } = this.pending;
    this.pending = pending;
  }

  async answer(request: SocialRequest, accepted: boolean): Promise<SocialAnswer | null> {
    if (this.responding || !this.requests.some((item) => item.id === request.id)) return null;
    const generation = this.network.current;
    this.responding = true;
    try {
      const reply = await this.call('social_answer', { id: request.id, accepted });
      return accepted && this.network.isCurrent(generation) ? this.accept(request, reply) : null;
    } catch (reason) {
      if (this.network.isCurrent(generation)) this.notify(errorMessage(reason), true);
      return null;
    } finally {
      this.requests = this.requests.filter((item) => item.id !== request.id);
      this.responding = false;
    }
  }

  private accept(request: SocialRequest, reply: unknown): SocialAnswer {
    const id = friendId(request.from.code);
    const result = parseAccepted(reply, id, request.type === 'invitation');
    if (!result?.friend || (request.type !== 'friendRequest' && !this.friend(id))) {
      throw new Error('This request could not be verified.');
    }
    this.remember(result.friend);
    if (request.type === 'friendRequest') this.notify(result.friend.name + ' is now a friend.');
    return result;
  }

  private receive(value: unknown): void {
    const event = parseSocialEvent(value);
    if (!event || this.disposed) return;
    if (event.type === 'expired') {
      this.requests = this.requests.filter((item) => item.id !== event.id);
      return;
    }
    const id = friendId(event.from.code);
    if (id === this.id || (event.type !== 'friendRequest' && !this.friend(id)) ||
      this.requests.length >= 8 || this.requests.some((item) => item.id === event.id)) return;
    this.requests = [...this.requests, event];
  }
}

function waitingMessage({ action, friend }: Contact): string {
  if (action.type === 'add') return 'Waiting for a response to your friend request.';
  if (action.type === 'sync') return 'Waiting for ' + friend?.name + ' to accept.';
  return 'Inviting ' + friend?.name + '…';
}

function declinedMessage({ action, friend }: Contact): string {
  if (action.type === 'add') return 'Friend request declined.';
  return friend?.name + (action.type === 'sync' ? ' declined to sync.' : ' declined the invite.');
}

function acceptedMessage(action: ContactAction, name: string): string {
  if (action.type === 'add') return name + ' is now a friend.';
  return name + (action.type === 'sync' ? ' accepted.' : ' accepted your invite.');
}
