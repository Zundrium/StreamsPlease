import assert from 'node:assert/strict';
import test from 'node:test';
import { errorMessage, toError } from '$lib/shared/errors';
import { mpvInitialOptions, subtitleLanguagePreference } from '$lib/player/mpv/options';
import {
  applyPlaybackProperty,
  formatPlaybackTime,
  nextPlaybackSpeed,
  percentToTime,
  reconcileSeekTarget,
  signalsPlaybackProgress
} from '$lib/player/playback-state';
import { isPointerAtEdge, relativePlacement, viewportMargins } from '$lib/player/controls/viewport';
import { isSupportedTrailerUrl, youtubeTrailerSearchPlaybackUrl } from '$lib/player/trailers/links';
import type { PlaybackState } from '$lib/player/types';

test('viewport helpers convert element rectangles into mpv margins and placements', () => {
  assert.deepEqual(viewportMargins({ left: 100, top: 50, right: 900, bottom: 550 }, 1000, 1000), {
    left: 0.1, right: 0.1, top: 0.05, bottom: 0.45
  });
  assert.deepEqual(viewportMargins({ left: -10, top: -10, right: 1010, bottom: 1010 }, 1000, 1000), {
    left: 0, right: 0, top: 0, bottom: 0
  });
  assert.deepEqual(
    relativePlacement({ left: 120, top: 80, width: 300, height: 200 }, { left: 20, top: 30 }),
    { left: 100, top: 50, width: 300, height: 200 }
  );
});

test('observed properties update playback state without touching unrelated fields', () => {
  const playback: PlaybackState = { paused: false, time: 1, duration: 10, volume: 80, muted: false, speed: 1 };
  assert.equal(applyPlaybackProperty(playback, 'pause', 1).paused, true);
  assert.equal(applyPlaybackProperty(playback, 'time-pos', null).time, 0);
  assert.equal(applyPlaybackProperty(playback, 'speed', null).speed, 1);
  assert.equal(applyPlaybackProperty(playback, 'media-title', 42).mediaTitle, undefined);
  assert.equal(applyPlaybackProperty(playback, 'path', 'x'), playback);
  assert.ok(signalsPlaybackProgress('duration', 5));
  assert.ok(!signalsPlaybackProgress('duration', 0));
  assert.ok(signalsPlaybackProgress('time-pos', 0));
  assert.ok(!signalsPlaybackProgress('time-pos', null));
  assert.equal(reconcileSeekTarget(30, 30.8), null);
  assert.equal(reconcileSeekTarget(30, 25), 30);
  assert.equal(reconcileSeekTarget(null, 25), null);
});

test('speed cycling, percent seeking, and subtitle preferences', () => {
  assert.deepEqual([1, 1.25, 1.5, 2, 0.75, 3].map(nextPlaybackSpeed), [1.25, 1.5, 2, 0.75, 1, 1]);
  assert.equal(percentToTime(50, 120), 60);
  assert.equal(percentToTime(150, 120), 120);
  assert.equal(percentToTime(-5, 120), 0);
  assert.equal(subtitleLanguagePreference('en'), 'en');
  assert.equal(subtitleLanguagePreference('nl'), 'nl,en');
  assert.equal(mpvInitialOptions('ja').slang, 'ja,en');
});

test('pointer edge detection hides player controls only at the surface border', () => {
  const rect = { left: 0, top: 40, right: 1000, bottom: 600 };
  assert.ok(isPointerAtEdge(rect, 0, 300));
  assert.ok(isPointerAtEdge(rect, 997, 300));
  assert.ok(isPointerAtEdge(rect, 500, 44));
  assert.ok(isPointerAtEdge(rect, 500, 599));
  assert.ok(!isPointerAtEdge(rect, 500, 300));
  assert.ok(!isPointerAtEdge(rect, 10, 60));
  assert.ok(isPointerAtEdge(rect, 10, 60, 12));
});

test('only https trailers from supported hosts or bundled searches are playable', () => {
  assert.ok(isSupportedTrailerUrl('https://www.youtube.com/watch?v=x'));
  assert.ok(isSupportedTrailerUrl('https://youtu.be/x'));
  assert.ok(isSupportedTrailerUrl('https://www.dailymotion.com/video/x'));
  assert.ok(isSupportedTrailerUrl(youtubeTrailerSearchPlaybackUrl('Black Torch')));
  assert.ok(!isSupportedTrailerUrl('http://www.youtube.com/watch?v=x'));
  assert.ok(!isSupportedTrailerUrl('https://evil-youtube.com/x'));
  assert.ok(!isSupportedTrailerUrl('https://sub.youtu.be/x'));
  assert.ok(!isSupportedTrailerUrl('not a url'));
});

test('error helpers normalize unknown rejection values', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage('plain'), 'plain');
  assert.equal(toError('plain').message, 'plain');
  const original = new Error('kept');
  assert.equal(toError(original), original);
});

test('playback times format as clock values', () => {
  assert.equal(formatPlaybackTime(0), '0:00');
  assert.equal(formatPlaybackTime(754.9), '12:34');
  assert.equal(formatPlaybackTime(3_725), '1:02:05');
  assert.equal(formatPlaybackTime(Number.NaN), '0:00');
});
