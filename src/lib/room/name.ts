import { cleanDisplayName, MAX_NAME_LENGTH } from '$lib/room/protocol';

const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SUFFIX_LENGTH = 6;

export function newRoomName(name: string): string {
  const random = crypto.getRandomValues(new Uint8Array(SUFFIX_LENGTH));
  const suffix = Array.from(random, value => LETTERS[value % LETTERS.length]).join('');
  const host = [...cleanDisplayName(name)].slice(0, MAX_NAME_LENGTH - SUFFIX_LENGTH - 3).join('').trim();
  return `${host} · ${suffix}`;
}
