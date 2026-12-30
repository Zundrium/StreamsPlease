import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTROL_AUTO_HIDE_MS, ControlVisibility, type ControlState } from '$lib/player/controls/auto-hide';

test('movement restarts the idle countdown', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states: ControlState[] = [];
  const controls = new ControlVisibility(state => states.push(state), () => true);
  controls.reveal('initial');
  t.mock.timers.tick(CONTROL_AUTO_HIDE_MS - 1);
  controls.reveal();
  t.mock.timers.tick(CONTROL_AUTO_HIDE_MS - 1);
  assert.deepEqual(states, ['initial', 'active']);
  t.mock.timers.tick(1);
  assert.equal(states.at(-1), 'hidden');
});

test('reset cancels the last reveal timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states: ControlState[] = [];
  const controls = new ControlVisibility(state => states.push(state), () => true);
  controls.reveal();
  controls.reset();
  t.mock.timers.tick(CONTROL_AUTO_HIDE_MS);
  assert.equal(states.at(-1), 'initial');
});

test('the current player decides whether to hide when the timer fires', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = true;
  const states: ControlState[] = [];
  const controls = new ControlVisibility(state => states.push(state), () => ready);
  controls.reveal();
  ready = false;
  t.mock.timers.tick(CONTROL_AUTO_HIDE_MS);
  assert.deepEqual(states, ['active']);
  ready = true;
  controls.reveal();
  controls.cancel();
  t.mock.timers.tick(CONTROL_AUTO_HIDE_MS);
  assert.deepEqual(states, ['active', 'active']);
});
