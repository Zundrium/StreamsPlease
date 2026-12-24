import { isRecord } from '$lib/catalog/guards';
import { cleanDisplayName } from '$lib/room/protocol';
import { friendId, friendCodeFromInvite, isDeviceId } from '$lib/social/codes';
import type { Friend, FriendProfile, FriendStatus, Series, SocialAnswer, SocialEvent, Watching } from '$lib/types';

function exact(record: Record<string, unknown>, ...keys: string[]): boolean {
  return Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key));
}

export function parseFriend(value: unknown): Friend | null {
  if (!isRecord(value) || !exact(value, 'name', 'code')) return null;
  const { name, code } = value;
  return typeof name === 'string' && name === cleanDisplayName(name) && typeof code === 'string' && friendId(code)
    ? { name, code }
    : null;
}

export function parseProfile(value: unknown): FriendProfile | null {
  if (!isRecord(value) || !exact(value, 'id', 'friends') || !isDeviceId(value.id)
    || !Array.isArray(value.friends) || value.friends.length > 128) return null;
  const ids = new Set([value.id]);
  const friends: Friend[] = [];
  for (const raw of value.friends) {
    const friend = parseFriend(raw);
    if (!friend || ids.has(friendId(friend.code))) return null;
    ids.add(friendId(friend.code));
    friends.push(friend);
  }
  return { id: value.id, friends };
}

export function parseWatching(value: unknown): Watching | null {
  if (!isRecord(value) || !exact(value, 'title', 'episode')) return null;
  const { title, episode } = value;
  return typeof title === 'string' && title.trim() && title.length <= 200 && !title.trimStart().startsWith('/')
    && !/[\p{Cc}\\\ufeff\u202a-\u202e\u2066-\u2069]|magnet:\?/iu.test(title) && typeof episode === 'string' && episode.length <= 16
    && !/[\p{Cc}\\/:\ufeff\u202a-\u202e\u2066-\u2069]/u.test(episode) ? { title, episode } : null;
}

export function parseSeries(value: unknown): Series | null {
  if (!isRecord(value)) return null;
  const { title, slug, imageUrl, anilistId } = value;
  const keys = ['title', 'slug', 'imageUrl', ...(anilistId === undefined ? [] : ['anilistId'])];
  if (!exact(value, ...keys) || typeof title !== 'string' || !parseWatching({ title, episode: '' })
    || typeof slug !== 'string' || !/^[a-z0-9-]{1,120}$/.test(slug)
    || typeof imageUrl !== 'string' || imageUrl.length > 500 || !/^(?:https:\/\/\S*|\/(?!\/)\S*)?$/.test(imageUrl)) return null;
  if (anilistId === undefined) return { title, slug, imageUrl };
  return typeof anilistId === 'number' && Number.isSafeInteger(anilistId) && anilistId > 0
    ? { title, slug, imageUrl, anilistId } : null;
}

export function parseStatus(value: unknown, expectedId: string): FriendStatus | null {
  if (!isRecord(value) || !exact(value, 'person', 'watching', 'rejoin')) return null;
  const person = parseFriend(value.person);
  const watching = parseWatching(value.watching);
  if (!person || friendId(person.code) !== expectedId || (value.watching !== null && !watching)) return null;
  const rejoin = value.rejoin;
  if (rejoin !== null && (typeof rejoin !== 'string' || friendId(friendCodeFromInvite(rejoin)) !== expectedId)) return null;
  return { person, watching, rejoin };
}

export function parseSocialEvent(value: unknown): SocialEvent | null {
  if (!isRecord(value) || !isDeviceId(value.id)) return null;
  const { type, id } = value;
  if (type === 'expired' && exact(value, 'type', 'id')) return { type, id };
  const from = parseFriend(value.from);
  if (!from) return null;
  if (type === 'friendRequest' && exact(value, 'type', 'id', 'from')) return { type, id, from };
  if (type === 'sync' && exact(value, 'type', 'id', 'from', 'series')) {
    const series = parseSeries(value.series);
    return series && { type, id, from, series };
  }
  if (type !== 'invitation' || !exact(value, 'type', 'id', 'from', 'watching')) return null;
  const watching = parseWatching(value.watching);
  return value.watching === null || watching ? { type, id, from, watching } : null;
}

export function parseAccepted(value: unknown, expectedId: string, joining: boolean): SocialAnswer | null {
  if (!isRecord(value) || !exact(value, 'friend', 'invite')) return null;
  const friend = parseFriend(value.friend);
  const { invite } = value;
  if (!friend || friendId(friend.code) !== expectedId) return null;
  if (!joining) return invite === null ? { friend, invite: null } : null;
  return typeof invite === 'string' && friendId(friendCodeFromInvite(invite)) === expectedId
    ? { friend, invite }
    : null;
}
