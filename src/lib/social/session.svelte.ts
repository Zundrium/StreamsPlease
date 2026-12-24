import { Generation } from '$lib/async/generation';
import { SerialQueue } from '$lib/async/serial-queue';
import type { BackendCall } from '$lib/backend';
import { errorMessage } from '$lib/errors';
import { cleanDisplayName, type RoomChannel } from '$lib/room/protocol';
import { loadSettings, saveSettings } from '$lib/settings';
import { friendId } from '$lib/social/codes';
import { parseAccepted, parseProfile, parseSocialEvent, parseStatus, parseWatching } from '$lib/social/protocol';
import type { Friend, FriendStatus, SocialAction, SocialAnswer, SocialRequest, Watching } from '$lib/types';

type Options = {
  call: BackendCall;
  channel: () => RoomChannel;
};

type Presence = Omit<FriendStatus, 'person'> | null;
type Notice = { text: string; error: boolean };

export class SocialSession {
  id = $state('');
  name = $state(loadSettings().roomDisplayName ?? '');
  startOnline = $state(loadSettings().startOnline !== false);
  shareActivity = $state(loadSettings().shareActivity === true);
  code = $state('');
  friends = $state.raw<Friend[]>([]);
  private byId = $derived(new Map(this.friends.map((friend) => [friendId(friend.code), friend])));
  requests = $state.raw<SocialRequest[]>([]);
  presence = $state.raw<Record<string, Presence>>({});
  pending = $state.raw<Record<string, SocialAction['type']>>({});
  notice = $state<Notice | null>(null);
  connecting = $state(false);
  responding = $state(false);
  profileError = $state('');
  private readonly call: BackendCall;
  private readonly channel: RoomChannel;
  private readonly network = new Generation();
  private readonly updates = new SerialQueue();
  private currentActivity = '';
  private disposed = false;

  constructor(options: Options) {
    this.call = options.call;
    this.channel = options.channel();
    this.channel.onmessage = (value) => this.receive(value);
  }

  async init(): Promise<void> {
    if (this.disposed) return;
    this.profileError = '';
    try {
      const profile = parseProfile(await this.call('social_profile', { name: this.name, onEvent: this.channel }));
      if (this.disposed) return;
      if (!profile) throw new Error('Your friends profile could not be read.');
      this.id = profile.id;
      this.friends = profile.friends;
      if (!this.name) this.rename('Viewer-' + this.id.slice(0, 6));
    } catch (reason) {
      this.profileError = errorMessage(reason);
    }
  }

  rename(name: string): void {
    this.name = cleanDisplayName(name);
    saveSettings({ roomDisplayName: this.name });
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
    void this.updates.run(async () => {
      if (this.disposed || key !== this.currentActivity) return;
      try {
        await this.call('social_update', { name, watching: activity });
      } catch (reason) {
        this.currentActivity = '';
        this.notify(errorMessage(reason), true);
      }
    });
  }

  async goOnline(): Promise<boolean> {
    if (!this.id || this.connecting || this.disposed) return false;
    if (this.code) return true;
    const generation = this.network.current;
    this.connecting = true;
    try {
      await this.updates.run(async () => undefined);
      if (!this.network.isCurrent(generation)) return false;
      const code = await this.call('social_online');
      if (!this.network.isCurrent(generation)) return false;
      if (friendId(code) !== this.id) throw new Error('Your friend code could not be verified.');
      this.code = code;
      return true;
    } catch (reason) {
      if (this.network.isCurrent(generation)) this.notify(errorMessage(reason), true);
      return false;
    } finally {
      if (this.network.isCurrent(generation)) this.connecting = false;
    }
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

  private remember(person: Friend, status?: FriendStatus): void {
    const id = friendId(person.code);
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
    const generation = this.network.current;
    const queue = [...this.friends];
    const current = () => isActive() && this.network.isCurrent(generation) && Boolean(this.code);
    const worker = async () => {
      while (current() && queue.length) {
        const person = queue.shift();
        if (!person) break;
        await this.checkFriend(person, current);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  }

  async remove(person: Friend): Promise<boolean> {
    const id = friendId(person.code);
    try {
      await this.call('social_remove', { code: person.code });
      const { [id]: _removed, ...others } = this.presence;
      this.presence = others;
      this.friends = this.friends.filter((friend) => friendId(friend.code) !== id);
      this.requests = this.requests.filter((request) => friendId(request.from.code) !== id);
      this.notify(person.name + ' was removed from your friends.');
      return true;
    } catch (reason) {
      this.notify(errorMessage(reason), true);
      return false;
    }
  }

  async send(code: string, action: Exclude<SocialAction, { type: 'status' }>): Promise<boolean> {
    const id = friendId(code);
    if (!id || id === this.id) {
      this.notify(id ? 'This is your own friend code.' : 'Enter a complete friend code starting with spfriend1:.', true);
      return false;
    }
    const adding = action.type === 'add';
    const friend = this.friend(id);
    if (this.pending[id] || (!adding && !friend) || this.disposed) return false;
    if (!this.code && !(await this.goOnline())) return false;
    const generation = this.network.current;
    this.pending = { ...this.pending, [id]: action.type };
    const syncing = action.type === 'sync';
    this.notify(adding ? 'Waiting for a response to your friend request.'
      : syncing ? 'Waiting for ' + friend?.name + ' to accept.' : 'Inviting ' + friend?.name + '…');
    try {
      const reply = await this.call('social_contact', { code, action });
      if (!this.network.isCurrent(generation) || (!adding && !this.friend(id))) return false;
      if (reply === null) {
        this.notify(adding ? 'Friend request declined.' : friend?.name + (syncing ? ' declined to sync.' : ' declined the invite.'));
        return false;
      }
      const status = parseStatus(reply, id);
      if (!status) throw new Error('The reply could not be verified.');
      this.remember(status.person, status);
      this.notify(adding ? status.person.name + ' is now a friend.' : status.person.name + (syncing ? ' accepted.' : ' accepted your invite.'));
      return true;
    } catch (reason) {
      if (this.network.isCurrent(generation)) this.notify(errorMessage(reason), true);
      return false;
    } finally {
      if (this.network.isCurrent(generation)) {
        const { [id]: _done, ...pending } = this.pending;
        this.pending = pending;
      }
    }
  }

  async answer(request: SocialRequest, accepted: boolean): Promise<SocialAnswer | null> {
    if (this.responding || !this.requests.some((item) => item.id === request.id)) return null;
    const generation = this.network.current;
    this.responding = true;
    try {
      const reply = await this.call('social_answer', { id: request.id, accepted });
      if (!accepted || !this.network.isCurrent(generation)) return null;
      const id = friendId(request.from.code);
      const joining = request.type === 'invitation';
      const result = parseAccepted(reply, id, joining);
      if (!result?.friend || (request.type !== 'friendRequest' && !this.friend(id))) throw new Error('This request could not be verified.');
      this.remember(result.friend);
      if (request.type === 'friendRequest') this.notify(result.friend.name + ' is now a friend.');
      return result;
    } catch (reason) {
      if (this.network.isCurrent(generation)) this.notify(errorMessage(reason), true);
      return null;
    } finally {
      this.requests = this.requests.filter((item) => item.id !== request.id);
      this.responding = false;
    }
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
