import { DAY_ORDER, type DayName } from '$lib/types';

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

export function nextAiringTime(
  { status, airingAt, day, time }: AiringInfo,
  now = Date.now()
): number | undefined {
  if (status !== undefined && status !== 'RELEASING') return;

  const timestamp = airingTimestamp(airingAt);
  if (status === 'RELEASING' && timestamp && timestamp * 1000 > now) return timestamp * 1000;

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

export function airingCountdown(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '';
  const seconds = Math.ceil(milliseconds / 1000);
  const days = Math.floor(seconds / 86400);
  const clock = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
  return days ? `${days}d ${clock}` : clock;
}
