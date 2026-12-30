import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { Generation } from '$lib/async/generation';
import { OperationTracker } from '$lib/async/operation-tracker';
import { startPolling } from '$lib/async/polling';
import { SerialQueue } from '$lib/async/serial-queue';

test('generation tokens go stale once a newer one is issued', () => {
  const generation = new Generation();
  const first = generation.next();
  assert.ok(generation.isCurrent(first));
  const second = generation.next();
  assert.ok(!generation.isCurrent(first));
  assert.ok(generation.isCurrent(second));
  assert.equal(generation.current, second);
});

test('serial queue runs tasks in order and keeps going after a failure', async () => {
  const queue = new SerialQueue();
  const order: string[] = [];
  const gate = Promise.withResolvers<void>();
  const first = queue.run(async () => {
    await gate.promise;
    order.push('first');
    throw new Error('boom');
  });
  const second = queue.run(async () => order.push('second'));
  gate.resolve();
  await assert.rejects(first, /boom/);
  assert.equal(await second, 2);
  assert.deepEqual(order, ['first', 'second']);
});

async function advanceTimers(t: TestContext, count: number) {
  for (let tick = 0; tick < count; tick += 1) {
    await settle();
    t.mock.timers.tick(1_000);
  }
  await settle();
}

test('polling repeats until the task asks to stop and survives rejected ticks', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const stop = startPolling(async () => {
    calls += 1;
    if (calls === 2) throw new Error('transient');
    return calls < 3;
  }, 1_000);
  await Promise.resolve();
  assert.equal(calls, 1);
  await advanceTimers(t, 4);
  assert.equal(calls, 3);
  stop();
});

test('stopping a poller prevents further ticks and reports inactivity to in-flight work', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers<void>();
  const observations: boolean[] = [];
  const stop = startPolling(async (isActive) => {
    await gate.promise;
    observations.push(isActive());
  }, 10);
  stop();
  gate.resolve();
  await settle();
  t.mock.timers.tick(100);
  await settle();
  assert.deepEqual(observations, [false]);
});

test('operation tracker settles every pending operation regardless of outcome', async () => {
  const tracker = new OperationTracker();
  const ok = Promise.withResolvers<void>();
  const bad = Promise.withResolvers<void>();
  const success = tracker.track(ok.promise);
  tracker.track(bad.promise).catch(() => undefined);
  assert.equal(tracker.size, 2);
  const settled = tracker.settled();
  ok.resolve();
  bad.reject(new Error('nope'));
  await settled;
  await success;
  await settle();
  assert.equal(tracker.size, 0);
});
