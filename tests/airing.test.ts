import assert from 'node:assert/strict';
import test from 'node:test';
import { airingCountdown, nextAiringTime } from '../src/lib/catalog/airing.ts';

const friday = { day: 'Friday', time: '17:00' } as const;
const now = new Date(2026, 11, 25, 16, 59, 30).getTime();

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

test('the countdown keeps the final second visible and disappears at airtime', () => {
  assert.equal(airingCountdown(183_845_000), '2d 03:04:05');
  assert.equal(airingCountdown(86_400_000), '1d 00:00:00');
  assert.equal(airingCountdown(86_399_000), '23:59:59');
  assert.equal(airingCountdown(1), '00:00:01');
  assert.equal(airingCountdown(0), '');
  assert.equal(airingCountdown(-1), '');
  assert.equal(airingCountdown(NaN), '');
});
