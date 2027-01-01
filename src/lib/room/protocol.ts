import { friendCodeFromInvite, friendId } from '$lib/social/codes';
import { hasExactKeys, isRecord } from '$lib/shared/guards';
import { PLAYBACK_SPEEDS } from '$lib/player/playback-state';

export const START_LEAD_MS = 500;
export const READY_BUFFER_SECONDS = 10;
export const LARGE_FILE_BYTES = 1.25 * 1024 ** 3;
export const LARGE_FILE_BUFFER_SECONDS = 300;
export const READY_SETTLE_MS = 300;
export const STATUS_HEARTBEAT_MS = 2_000;
export const STATUS_PROGRESS_INTERVAL_MS = 500;
export const GUEST_REQUEST_INTERVAL_MS = 300;
export const STATE_HEARTBEAT_PLAYING_MS = 2_000;
export const STATE_HEARTBEAT_PAUSED_MS = 5_000;
export const STATE_BROADCAST_INTERVAL_MS = 100;
export const ROSTER_BROADCAST_INTERVAL_MS = 250;
export const QUEUE_BROADCAST_INTERVAL_MS = 250;
export const JOIN_SETTLE_MS = 10_000;
export const PEER_SILENCE_MS = 15_000;
export const TICK_MS = 1_000;
export const PAUSED_ALIGN_SECONDS = 0.1;
export const DRIFT_OK_SECONDS = 0.08;
export const DRIFT_SETTLED_SECONDS = 0.03;
export const DRIFT_HARD_SECONDS = 1.5;
export const DRIFT_CORRECTION_RATIO = 0.05;
export const SPEED_CORRECTION_INTERVAL_MS = 1_000;
export const HARD_SEEK_INTERVAL_MS = 5_000;
export const END_OF_FILE_SECONDS = 0.5;
export const CLOCK_SAMPLE_WINDOW = 8;
export const CLOCK_BURST_SAMPLES = 5;
export const CLOCK_BURST_INTERVAL_MS = 200;
export const CLOCK_SAMPLE_INTERVAL_MS = 10_000;

export const MAX_PARTICIPANTS = 8;
export const MAX_QUEUE_ITEMS = 20;
export const MAX_NAME_LENGTH = 24;
const MAX_TITLE_LENGTH = 200;
export const MAX_ROOM_MAGNET_BYTES = 8_192;
export const MAX_POSITION_SECONDS = 86_400;
export { INVITE_PREFIX, MAX_INVITE_LENGTH } from '$lib/social/codes';
export const DEFAULT_GUEST_NAME = 'Guest';

export type RoomMedia = {
  magnet: string;
  title: string;
  episode: string;
  slug: string;
  anilistId?: number;
  imageUrl: string;
  quality: string;
  seeders?: number;
};

type RoomEpisode = Omit<RoomMedia, 'magnet' | 'quality' | 'seeders'>;

export type QueueItem = RoomEpisode & {
  id: number;
  addedBy: number;
  addedByName: string;
};

export const ROOM_STAGES = ['preparing', 'check', 'started'] as const;
export type RoomStage = (typeof ROOM_STAGES)[number];

export type RoomState = {
  seq: number;
  epoch: number;
  mediaSeq: number;
  media: RoomMedia | null;
  stage: RoomStage;
  playing: boolean;
  wantsPlay: boolean;
  position: number;
  hostTime: number;
  speed: number;
};

export const PARTICIPANT_PHASES = ['idle', 'loading', 'ready', 'away', 'error'] as const;
export type ParticipantPhase = (typeof PARTICIPANT_PHASES)[number];

export type RoomTransfer = { peers: number; downloadMbps: number };

export type GuestStatus = {
  epoch: number;
  phase: ParticipantPhase;
  progress: number | null;
  confirmed: boolean;
  transfer?: RoomTransfer;
};

export type Participant = {
  id: number;
  name: string;
  friendCode?: string;
  host: boolean;
  phase: ParticipantPhase;
  progress: number | null;
  confirmed: boolean;
  blocking: boolean;
  transfer?: RoomTransfer;
};

export const PEER_LEFT_REASONS = ['left', 'lost', 'removed'] as const;
export type PeerLeftReason = (typeof PEER_LEFT_REASONS)[number];
export const ROOM_CLOSE_REASONS = ['ended', 'removed', 'full', 'locked', 'hostLost', 'failed'] as const;
export type RoomCloseReason = (typeof ROOM_CLOSE_REASONS)[number];
export type RoomLinkStatus = 'connected' | 'reconnecting';
export type RoomRoute = 'direct' | 'relay';

export type RoomEvent =
  | { type: 'peerJoined'; id: number; person: number; name: string; friendCode?: string }
  | { type: 'peerLeft'; id: number; reason: PeerLeftReason }
  | { type: 'peerStatus'; id: number; status: GuestStatus }
  | { type: 'peerPing'; id: number; pingId: number; sentAt: number }
  | { type: 'peerPlayback'; id: number; playing: boolean }
  | { type: 'peerEnqueue'; id: number; media: RoomMedia }
  | { type: 'peerDequeue'; id: number; item: number }
  | { type: 'inviteChanged'; invite: string }
  | { type: 'state'; state: RoomState }
  | { type: 'roster'; participants: Participant[] }
  | { type: 'queue'; items: QueueItem[] }
  | { type: 'pong'; pingId: number; sentAt: number; hostTime: number }
  | { type: 'link'; status: RoomLinkStatus }
  | { type: 'route'; id: number; route: RoomRoute }
  | { type: 'closed'; reason: RoomCloseReason };

export type RoomOutbound =
  | { type: 'state'; state: RoomState }
  | { type: 'roster'; participants: Participant[] }
  | { type: 'queue'; items: QueueItem[] }
  | { type: 'pong'; id: number; pingId: number; sentAt: number; hostTime: number }
  | { type: 'status'; status: GuestStatus }
  | { type: 'ping'; pingId: number; sentAt: number }
  | { type: 'playback'; playing: boolean }
  | { type: 'enqueue'; media: RoomMedia }
  | { type: 'dequeue'; item: number };

export interface RoomTransport {
  send(message: RoomOutbound): void;
}

export type RoomChannel = { onmessage: (event: unknown) => void };

export type SetTimer = (callback: () => void, ms: number) => () => void;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\ufeff\u202a-\u202e\u2066-\u2069]/;
const CONTROL_CHARACTERS_GLOBAL = /[\u0000-\u001f\u007f-\u009f\ufeff\u202a-\u202e\u2066-\u2069]+/g;
const MAGNET_INFO_HASH = /[?&]xt=urn:btih:(?:[0-9a-fA-F]{40}|[a-zA-Z2-7]{32})(?:&|$)/;
const SLUG = /^[a-z0-9-]*$/;

export const INITIAL_ROOM_STATE: RoomState = {
  seq: 0,
  epoch: 0,
  mediaSeq: 0,
  media: null,
  stage: 'started',
  playing: false,
  wantsPlay: false,
  position: 0,
  hostTime: 0,
  speed: 1
};

function cleanText(input: string): string {
  return input.replace(CONTROL_CHARACTERS_GLOBAL, ' ').replace(/\s+/g, ' ').trim();
}

export function cleanTitle(input: string): string {
  return cleanText(input).slice(0, MAX_TITLE_LENGTH).replace(/[\ud800-\udbff]$/, '').trim();
}

export function cleanDisplayName(input: string): string {
  return [...cleanText(input)].slice(0, MAX_NAME_LENGTH).join('').trim() || DEFAULT_GUEST_NAME;
}

export function isPlaybackSpeed(value: unknown): value is (typeof PLAYBACK_SPEEDS)[number] {
  return (PLAYBACK_SPEEDS as readonly unknown[]).includes(value);
}

export function clampPosition(position: number, duration = 0): number {
  if (!Number.isFinite(position)) return 0;
  const limit = duration > 0 ? Math.min(duration, MAX_POSITION_SECONDS) : MAX_POSITION_SECONDS;
  return Math.max(0, Math.min(limit, position));
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPeerCount(value: unknown): value is number {
  return isCount(value) && value <= 0xffff_ffff;
}

function isInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isClockTime(value: unknown): value is number {
  return isInRange(value, 0, Number.MAX_SAFE_INTEGER);
}

function isText(value: unknown, max: number, min = 0): value is string {
  return (
    typeof value === 'string' &&
    value.length >= min &&
    value.length <= max &&
    !CONTROL_CHARACTERS.test(value)
  );
}

function isMember<T extends string>(value: unknown, members: readonly T[]): value is T {
  return (members as readonly unknown[]).includes(value);
}

function isName(value: unknown): value is string {
  return isText(value, MAX_NAME_LENGTH * 2, 1) && [...value].length <= MAX_NAME_LENGTH && value === cleanDisplayName(value);
}

export function isRoomMagnet(value: unknown): value is string {
  return (
    isText(value, MAX_ROOM_MAGNET_BYTES) &&
    new TextEncoder().encode(value).length <= MAX_ROOM_MAGNET_BYTES &&
    value.startsWith('magnet:?') &&
    MAGNET_INFO_HASH.test(value)
  );
}

function isImageUrl(value: unknown): value is string {
  return (
    value === '' ||
    (isText(value, 500) &&
      !/\s/.test(value) &&
      (value.startsWith('https://') || (value.startsWith('/') && !value.startsWith('//'))))
  );
}

function parseRoomEpisode({ title, episode, slug, imageUrl, anilistId }: Record<string, unknown>): RoomEpisode | null {
  if (
    !isText(title, MAX_TITLE_LENGTH, 1) ||
    !isText(episode, 16) ||
    !isText(slug, 120) ||
    !SLUG.test(slug) ||
    !isImageUrl(imageUrl)
  ) {
    return null;
  }
  if (anilistId === undefined) return { title, episode, slug, imageUrl };
  if (!isCount(anilistId) || anilistId === 0) return null;
  return { title, episode, slug, anilistId, imageUrl };
}

export function parseRoomMedia(value: unknown): RoomMedia | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['magnet', 'title', 'episode', 'slug', 'imageUrl', 'quality'], ['anilistId', 'seeders'])
  ) {
    return null;
  }
  const { magnet, quality, seeders } = value;
  const episode = parseRoomEpisode(value);
  if (!episode || !isRoomMagnet(magnet) || !isText(quality, 8)) return null;
  if (seeders !== undefined && !isPeerCount(seeders)) return null;
  return { ...episode, magnet, quality, ...(seeders !== undefined && { seeders }) };
}

function parseQueueItem(value: unknown): QueueItem | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['id', 'title', 'episode', 'slug', 'imageUrl', 'addedBy', 'addedByName'], ['anilistId'])
  ) {
    return null;
  }
  const { id, addedBy, addedByName } = value;
  const episode = parseRoomEpisode(value);
  if (!episode || !isCount(id) || !isCount(addedBy) || !isName(addedByName)) return null;
  return { ...episode, id, addedBy, addedByName };
}

export function parseQueue(value: unknown): QueueItem[] | null {
  if (!Array.isArray(value) || value.length > MAX_QUEUE_ITEMS) return null;
  const items: QueueItem[] = [];
  for (const entry of value) {
    const item = parseQueueItem(entry);
    if (!item || items.some((other) => other.id === item.id)) return null;
    items.push(item);
  }
  return items;
}

export function roomMediaFrom(source: RoomMedia, { includeSeeders = false } = {}): RoomMedia | null {
  const { title, episode, slug, anilistId, imageUrl, quality, seeders } = source;
  const media: RoomMedia = { magnet: source.magnet.trim(), title, episode, slug, imageUrl, quality };
  if (includeSeeders && isPeerCount(seeders)) media.seeders = seeders;
  return parseRoomMedia(typeof anilistId === 'number' && anilistId > 0 ? { ...media, anilistId } : media);
}

const STATE_KEYS = [
  'seq', 'epoch', 'mediaSeq', 'media', 'stage', 'playing', 'wantsPlay', 'position', 'hostTime', 'speed'
];

type Fields = Record<string, unknown>;

function parsePlayback({ stage, playing, wantsPlay, position, hostTime, speed }: Fields, hasMedia: boolean) {
  if (!isMember(stage, ROOM_STAGES) || typeof playing !== 'boolean' || typeof wantsPlay !== 'boolean') return null;
  if (!isInRange(position, 0, MAX_POSITION_SECONDS) || !isClockTime(hostTime) || !isPlaybackSpeed(speed)) return null;
  if (!hasMedia && (playing || stage !== 'started')) return null;
  if (playing && stage !== 'started') return null;
  return { stage, playing, wantsPlay, position, hostTime, speed };
}

export function parseRoomState(value: unknown): RoomState | null {
  if (!isRecord(value) || !hasExactKeys(value, STATE_KEYS)) return null;
  const { seq, epoch, mediaSeq } = value;
  const media = value.media === null ? null : parseRoomMedia(value.media);
  if (!isCount(seq) || !isCount(epoch) || !isCount(mediaSeq)) return null;
  if (value.media !== null && !media) return null;
  const playback = parsePlayback(value, media !== null);
  return playback ? { seq, epoch, mediaSeq, media, ...playback } : null;
}

function parseTransfer(value: unknown): RoomTransfer | null {
  if (!isRecord(value) || !hasExactKeys(value, ['peers', 'downloadMbps'])) return null;
  const { peers, downloadMbps } = value;
  if (!isPeerCount(peers) || !isInRange(downloadMbps, 0, 1_000_000)) return null;
  return { peers, downloadMbps };
}

function parseReadiness({ phase, progress, confirmed, transfer }: Fields) {
  if (!isMember(phase, PARTICIPANT_PHASES) || typeof confirmed !== 'boolean') return null;
  if (progress !== null && !isInRange(progress, 0, 1)) return null;
  if (transfer === undefined) return { phase, progress, confirmed };
  const parsed = parseTransfer(transfer);
  if (!parsed || (phase !== 'loading' && phase !== 'ready')) return null;
  return { phase, progress, confirmed, transfer: parsed };
}

export function parseGuestStatus(value: unknown): GuestStatus | null {
  if (!isRecord(value) || !hasExactKeys(value, ['epoch', 'phase', 'progress', 'confirmed'], ['transfer'])) return null;
  const readiness = parseReadiness(value);
  return isCount(value.epoch) && readiness ? { epoch: value.epoch, ...readiness } : null;
}

function isOptionalCode(code: unknown): code is string | undefined {
  return code === undefined || (typeof code === 'string' && Boolean(friendId(code)));
}

function parseParticipant(value: unknown): Participant | null {
  const keys = ['id', 'name', 'host', 'phase', 'progress', 'confirmed', 'blocking'];
  if (!isRecord(value) || !hasExactKeys(value, keys, ['friendCode', 'transfer'])) return null;
  const { id, name, host, blocking, friendCode } = value;
  if (!isOptionalCode(friendCode) || !isCount(id) || !isName(name)) return null;
  if (typeof host !== 'boolean' || host !== (id === 0) || typeof blocking !== 'boolean') return null;
  const readiness = parseReadiness(value);
  if (!readiness) return null;
  return { id, name, host, ...readiness, blocking, ...(friendCode ? { friendCode } : {}) };
}

export function parseParticipants(value: unknown): Participant[] | null {
  if (!Array.isArray(value) || value.length > MAX_PARTICIPANTS) return null;
  const participants: Participant[] = [];
  for (const item of value) {
    const participant = parseParticipant(item);
    if (!participant || participants.some((other) => other.id === participant.id ||
      (participant.friendCode && friendId(other.friendCode) === friendId(participant.friendCode)))) return null;
    participants.push(participant);
  }
  return participants;
}

type EventParsers = {
  [K in RoomEvent['type']]: (value: Fields) => Extract<RoomEvent, { type: K }> | null;
};

function exact(value: Fields, ...keys: string[]): boolean {
  return hasExactKeys(value, ['type', ...keys]);
}

function isPeer(id: unknown): id is number {
  return isCount(id) && id > 0;
}

const eventParsers: EventParsers = {
  peerJoined(value) {
    const { id, person, name, friendCode } = value;
    if (!isOptionalCode(friendCode)) return null;
    return hasExactKeys(value, ['type', 'id', 'person', 'name'], ['friendCode']) &&
      isPeer(id) && isCount(person) && isName(name)
      ? { type: 'peerJoined', id, person, name, ...(friendCode ? { friendCode } : {}) }
      : null;
  },
  peerLeft(value) {
    const { id, reason } = value;
    return exact(value, 'id', 'reason') && isPeer(id) && isMember(reason, PEER_LEFT_REASONS)
      ? { type: 'peerLeft', id, reason }
      : null;
  },
  peerStatus(value) {
    const { id } = value;
    const status = parseGuestStatus(value.status);
    return exact(value, 'id', 'status') && isPeer(id) && status
      ? { type: 'peerStatus', id, status }
      : null;
  },
  peerPing(value) {
    const { id, pingId, sentAt } = value;
    return exact(value, 'id', 'pingId', 'sentAt') && isPeer(id) && isCount(pingId) && isClockTime(sentAt)
      ? { type: 'peerPing', id, pingId, sentAt }
      : null;
  },
  peerPlayback(value) {
    const { id, playing } = value;
    return exact(value, 'id', 'playing') && isPeer(id) && typeof playing === 'boolean'
      ? { type: 'peerPlayback', id, playing }
      : null;
  },
  peerEnqueue(value) {
    const { id } = value;
    const media = parseRoomMedia(value.media);
    return exact(value, 'id', 'media') && isPeer(id) && media ? { type: 'peerEnqueue', id, media } : null;
  },
  peerDequeue(value) {
    const { id, item } = value;
    return exact(value, 'id', 'item') && isPeer(id) && isCount(item) ? { type: 'peerDequeue', id, item } : null;
  },
  inviteChanged(value) {
    const { invite } = value;
    return exact(value, 'invite') && typeof invite === 'string' && friendCodeFromInvite(invite)
      ? { type: 'inviteChanged', invite }
      : null;
  },
  state(value) {
    const state = parseRoomState(value.state);
    return exact(value, 'state') && state ? { type: 'state', state } : null;
  },
  roster(value) {
    const participants = parseParticipants(value.participants);
    return exact(value, 'participants') && participants ? { type: 'roster', participants } : null;
  },
  queue(value) {
    const items = parseQueue(value.items);
    return exact(value, 'items') && items ? { type: 'queue', items } : null;
  },
  pong(value) {
    const { pingId, sentAt, hostTime } = value;
    return exact(value, 'pingId', 'sentAt', 'hostTime') && isCount(pingId) && isClockTime(sentAt) && isClockTime(hostTime)
      ? { type: 'pong', pingId, sentAt, hostTime }
      : null;
  },
  link(value) {
    const { status } = value;
    return exact(value, 'status') && isMember(status, ['connected', 'reconnecting'] as const)
      ? { type: 'link', status }
      : null;
  },
  route(value) {
    const { id, route } = value;
    return exact(value, 'id', 'route') && isCount(id) && isMember(route, ['direct', 'relay'] as const)
      ? { type: 'route', id, route }
      : null;
  },
  closed(value) {
    const { reason } = value;
    return exact(value, 'reason') && isMember(reason, ROOM_CLOSE_REASONS) ? { type: 'closed', reason } : null;
  }
};

function isEventType(type: unknown): type is RoomEvent['type'] {
  return typeof type === 'string' && Object.hasOwn(eventParsers, type);
}

export function parseRoomEvent(value: unknown): RoomEvent | null {
  if (!isRecord(value)) return null;
  const { type } = value;
  return isEventType(type) ? eventParsers[type](value) : null;
}
