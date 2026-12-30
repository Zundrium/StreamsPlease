import assert from 'node:assert/strict';
import test from 'node:test';
import { progressFrame } from '$lib/ui/progress/motion';

test('animated counts are integral and delayed and final frames use exact values', () => {
  const from = { value: 2, remaining: 18, percent: 10 };
  const to = { value: 13, remaining: 7, percent: 65 };
  assert.equal(progressFrame(from, to, -1), from);
  assert.deepEqual(progressFrame(from, to, 0.5), { value: 12, remaining: 8, percent: 61.5625 });
  assert.equal(progressFrame(from, to, 1.1), to);
});
