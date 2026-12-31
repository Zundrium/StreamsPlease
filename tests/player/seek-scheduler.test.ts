import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { SeekScheduler } from '$lib/player/controls/seek-scheduler';

class SeekFixture {
  seekable = true;
  readonly errors: number[] = [];
  readonly performed: number[] = [];
  readonly pending: PromiseWithResolvers<void>[] = [];
  readonly tracked: Promise<void>[] = [];
  readonly seeks = new SeekScheduler({
    perform: target => {
      this.performed.push(target);
      const next = Promise.withResolvers<void>();
      this.pending.push(next);
      return next.promise;
    },
    canSeek: () => this.seekable,
    landingTimeoutMs: 1_500,
    onError: target => this.errors.push(target),
    track: operation => {
      this.tracked.push(operation);
      return operation;
    }
  });

  async land(index: number) {
    this.pending[index].resolve();
    await settle();
    this.seeks.landed();
    await settle();
  }
}

test('seeks issued while one is in flight collapse into the latest target', async () => {
  const fixture = new SeekFixture();
  const { seeks, performed, errors } = fixture;
  seeks.schedule(10);
  seeks.schedule(20);
  seeks.schedule(30);
  assert.equal(seeks.pendingTarget, 30);
  await fixture.land(0);
  await fixture.land(1);
  assert.deepEqual(performed, [10, 30]);
  assert.equal(seeks.pendingTarget, null);
  assert.deepEqual(errors, []);
});

test('invalidation drops queued seeks and silences errors from stale ones', async () => {
  const { seeks, performed, pending, errors } = new SeekFixture();
  seeks.schedule(1);
  seeks.schedule(2);
  seeks.invalidate();
  pending[0].reject(new Error('stale'));
  await settle();
  assert.deepEqual(performed, [1]);
  assert.deepEqual(errors, []);
  seeks.schedule(3);
  pending[1].resolve();
  await settle();
  assert.deepEqual(performed, [1, 3]);
});

test('a seek for the new episode runs once the old episode’s in-flight seek settles', async () => {
  const fixture = new SeekFixture();
  const { seeks, performed, pending, errors } = fixture;
  for (const target of [10, 20]) seeks.schedule(target);
  seeks.invalidate();
  seeks.schedule(35);
  assert.deepEqual(performed, [10]);
  pending[0].reject(new Error('previous episode'));
  await settle();
  assert.deepEqual(performed, [10, 35]);
  assert.deepEqual(errors, []);
  await fixture.land(1);
  assert.equal(seeks.pendingTarget, null);
});

test('failed current seeks are reported and seeking waits for a seekable player', async () => {
  const fixture = new SeekFixture();
  fixture.seekable = false;
  fixture.seeks.schedule(5);
  await settle();
  assert.deepEqual(fixture.errors, []);
  assert.deepEqual(fixture.performed, []);
  fixture.seekable = true;
  fixture.seeks.schedule(6);
  fixture.pending[0].reject(new Error('nope'));
  await settle();
  assert.deepEqual(fixture.errors, [6]);
  assert.equal(fixture.tracked.length, 1);
});

test('rapid presses wait for the frame of the running seek and end on the last target', async () => {
  const fixture = new SeekFixture();
  const { seeks, performed, pending, tracked } = fixture;
  seeks.schedule(10);
  pending[0].resolve();
  await settle();
  for (let press = 2; press <= 20; press += 1) seeks.schedule(press * 10);
  assert.deepEqual(performed, [10]);
  await tracked[0];
  seeks.landed();
  await fixture.land(1);
  assert.deepEqual(performed, [10, 200]);
  assert.equal(seeks.pendingTarget, null);
});

test('a frame reported before the command returns still releases the next seek', async () => {
  const { seeks, performed, pending } = new SeekFixture();
  seeks.schedule(10);
  seeks.schedule(20);
  seeks.landed();
  assert.deepEqual(performed, [10]);
  pending[0].resolve();
  await settle();
  assert.deepEqual(performed, [10, 20]);
  seeks.invalidate();
});

test('a seek without a frame gives way after the timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { seeks, performed, pending } = new SeekFixture();
  for (const target of [10, 20]) seeks.schedule(target);
  pending[0].resolve();
  await settle();
  t.mock.timers.tick(1_499);
  assert.deepEqual(performed, [10]);
  t.mock.timers.tick(1);
  assert.deepEqual(performed, [10, 20]);
  seeks.invalidate();
});

test('a new episode does not wait for the frame of the previous episode', async () => {
  const { seeks, performed, pending } = new SeekFixture();
  seeks.schedule(10);
  pending[0].resolve();
  await settle();
  seeks.invalidate();
  seeks.schedule(5);
  assert.deepEqual(performed, [10, 5]);
  seeks.invalidate();
});
