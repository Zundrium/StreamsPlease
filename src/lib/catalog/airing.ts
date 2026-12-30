import { DAY_ORDER, type AniListDate, type DayName } from '$lib/catalog/types';

export type AiringBadge = 'Airing' | 'Just finished airing';
export const AIRING_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

interface AiringInfo {
  status?: string;
  airingAt?: number;
  day?: DayName;
  time?: string;
}

export function airingTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 10_000_000_000
    ? value
    : undefined;
}

export function airingDateTimestamp(value?: AniListDate): number | undefined {
  const { year, month, day } = value ?? {};
  if (!year || !month || !day || ![year, month, day].every(Number.isInteger)) return;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return;
  return airingTimestamp(date.getTime() / 1000);
}

export function airingBadge(status?: string, finishedAt?: number, now = Date.now()): AiringBadge | undefined {
  if (status === 'RELEASING') return 'Airing';
  if (status !== 'FINISHED' || !finishedAt) return;
  const elapsed = now - finishedAt * 1000;
  if (elapsed >= 0 && elapsed < AIRING_GRACE_MS) return 'Just finished airing';
}

export function nextAiringTime(
  { status, airingAt, day, time }: AiringInfo,
  now = Date.now()
): number | undefined {
  if (status !== undefined && status !== 'RELEASING') return;

  const timestamp = airingTimestamp(airingAt);
  if (status === 'RELEASING' && timestamp && timestamp * 1000 > now) return timestamp * 1000;

  return scheduledTime(day, time, now);
}

function scheduledTime(day: DayName | undefined, time: string | undefined, now: number): number | undefined {
  if (!day || !DAY_ORDER.includes(day) || typeof time !== 'string') return;
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return;

  const next = new Date(now);
  const daysAhead = (DAY_ORDER.indexOf(day) + 1 - next.getDay() + 7) % 7;
  next.setDate(next.getDate() + daysAhead);
  next.setHours(Number(match[1]), Number(match[2]), 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 7);
  return next.getTime();
}

function formatUnit(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export function airingCountdown(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '';
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds >= 86_400) return formatUnit(Math.floor(seconds / 86_400), 'day');
  if (seconds >= 3_600) return formatUnit(Math.floor(seconds / 3_600), 'hour');
  if (seconds >= 60) return formatUnit(Math.floor(seconds / 60), 'minute');
  return formatUnit(Math.max(1, seconds), 'second');
}
