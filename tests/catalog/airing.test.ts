import assert from 'node:assert/strict';
import test from 'node:test';
import { airingBadge, airingCountdown, airingDateTimestamp, nextAiringTime } from '$lib/catalog/airing';

const friday = { day: 'Friday', time: '17:00' } as const;
const now = new Date(2026, 11, 25, 16, 59, 30).getTime();

test('airing badges use seven days from a real calendar date and ignore planned releases', () => {
  const end = airingDateTimestamp({ year: 2026, month: 12, day: 25 })!;
  assert.equal(end * 1000, new Date(2026, 11, 25).getTime());
  assert.equal(airingBadge('RELEASING', end, now), 'Airing');
  assert.equal(airingBadge('FINISHED', end, end * 1000 - 1), undefined);
  assert.equal(airingBadge('FINISHED', end, end * 1000), 'Just finished airing');
  assert.equal(airingBadge('FINISHED', end, end * 1000 + 604_799_999), 'Just finished airing');
  assert.equal(airingBadge('FINISHED', end, end * 1000 + 604_800_000), undefined);
  for (const status of [undefined, 'HIATUS', 'NOT_YET_RELEASED', 'CANCELLED']) {
    assert.equal(airingBadge(status, end, now), undefined);
  }
});

test('the airing date requires a complete and valid calendar date', () => {
  for (const value of [undefined, {}, { year: 2026, month: 12 }, { year: 2026, month: 2, day: 29 },
    { year: 2026, month: 13, day: 1 }, { year: 2026, month: 10, day: 1.5 }]) {
    assert.equal(airingDateTimestamp(value), undefined);
  }
});

test('only active releases can use the next episode or weekly slot', () => {
  const airingAt = now / 1000 + 90;
  for (const status of ['FINISHED', 'CANCELLED', 'HIATUS', 'NOT_YET_RELEASED', 'unknown']) {
    assert.equal(nextAiringTime({ ...friday, status, airingAt }, now), undefined);
  }
  assert.equal(nextAiringTime({ airingAt }, now), undefined);
  assert.equal(nextAiringTime({ status: 'RELEASING', airingAt, ...friday }, now), now + 90_000);
  assert.equal(nextAiringTime({ status: 'RELEASING', airingAt: now / 1000 }, now), undefined);
  assert.equal(nextAiringTime({ status: 'RELEASING', airingAt: now / 1000 - 1 }, now), undefined);
});

test('weekly times use local calendar days, including today and the next week', () => {
  assert.equal(nextAiringTime(friday, now), new Date(2026, 11, 25, 17).getTime());
  assert.equal(nextAiringTime(friday, now + 60_000), new Date(2027, 0, 1, 17).getTime());
  assert.equal(nextAiringTime({ day: 'Sunday', time: '00:00' }, now), new Date(2026, 11, 27).getTime());
  assert.equal(nextAiringTime({ day: 'Monday', time: '9:05' }, now), new Date(2026, 11, 28, 9, 5).getTime());
});

test('incomplete or malformed timing data cannot produce a countdown', () => {
  assert.equal(nextAiringTime({ status: 'RELEASING' }, now), undefined);
  assert.equal(nextAiringTime({ time: '17:00' }, now), undefined);
  for (const time of ['', '24:00', '11:61', '12:00:00', '17', '-1:00', '17:00 CET']) {
    assert.equal(nextAiringTime({ day: 'Friday', time }, now), undefined);
  }
  for (const airingAt of [NaN, Infinity, -1, 0, now + 90_000, Number.MAX_SAFE_INTEGER]) {
    assert.equal(nextAiringTime({ status: 'RELEASING', airingAt }, now), undefined);
  }
});

test('the countdown shows only the largest full unit with the correct plural', () => {
  assert.equal(airingCountdown(183_845_000), '2 days');
  assert.equal(airingCountdown(86_400_000), '1 day');
  assert.equal(airingCountdown(86_399_999), '23 hours');
  assert.equal(airingCountdown(3_600_000), '1 hour');
  assert.equal(airingCountdown(3_599_999), '59 minutes');
  assert.equal(airingCountdown(60_000), '1 minute');
  assert.equal(airingCountdown(59_999), '59 seconds');
});

test('the countdown keeps the final second visible and disappears at airtime', () => {
  assert.equal(airingCountdown(1), '1 second');
  assert.equal(airingCountdown(0), '');
  assert.equal(airingCountdown(-1), '');
  assert.equal(airingCountdown(NaN), '');
});
