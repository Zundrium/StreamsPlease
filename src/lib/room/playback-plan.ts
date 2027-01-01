import {
  DRIFT_CORRECTION_RATIO,
  DRIFT_HARD_SECONDS,
  DRIFT_OK_SECONDS,
  DRIFT_SETTLED_SECONDS,
  HARD_SEEK_INTERVAL_MS,
  PAUSED_ALIGN_SECONDS,
  SPEED_CORRECTION_INTERVAL_MS,
  clampPosition,
  type RoomMedia,
  type RoomTransfer,
  type RoomState
} from '$lib/room/protocol';
import type { Phase } from '$lib/player/types';

export type LocalPlayback = {
  loaded: boolean;
  phase: Phase;
  paused: boolean;
  position: number;
  sampledAt: number;
  duration: number;
  bufferedAhead: number | null;
  downloaded: boolean;
  fileBytes: number;
  seeking: boolean;
  transfer?: RoomTransfer;
};

export const IDLE_PLAYBACK: LocalPlayback = {
  loaded: false,
  phase: 'idle',
  paused: true,
  position: 0,
  sampledAt: 0,
  duration: 0,
  bufferedAhead: null,
  downloaded: false,
  fileBytes: 0,
  seeking: false
};

export interface PlaybackPort {
  load(media: RoomMedia, position: number): Promise<void>;
  stop(): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  seek(position: number): void;
  setSpeed(speed: number): Promise<void>;
}

export type PlayerAction =
  | { type: 'stop' }
  | { type: 'load'; media: RoomMedia; position: number }
  | { type: 'seek'; position: number; pause: boolean; settle: boolean }
  | { type: 'pause' }
  | { type: 'play'; at: number | null }
  | { type: 'speed'; speed: number };

export type ReconcileMemory = {
  mediaSeq: number | null;
  epoch: number | null;
  alignedPosition: number | null;
  speed: number | null;
  correction: -1 | 0 | 1;
  correctedAt: number;
  hardSeekAt: number;
};

export type ReconcileContext = {
  now: number;
  hostNow: number;
  synced: boolean;
  attached: boolean;
  ready: boolean;
  correctDrift: boolean;
};

export type ReconcileResult = { action: PlayerAction | null; memory: ReconcileMemory };

export const EMPTY_MEMORY: ReconcileMemory = {
  mediaSeq: null,
  epoch: null,
  alignedPosition: null,
  speed: null,
  correction: 0,
  correctedAt: Number.NEGATIVE_INFINITY,
  hardSeekAt: Number.NEGATIVE_INFINITY
};

export function expectedPosition(target: RoomState, hostNow: number): number {
  if (!target.playing) return target.position;
  const elapsed = Math.max(0, hostNow - target.hostTime) / 1000;
  return clampPosition(target.position + elapsed * target.speed);
}

export function extrapolatedPosition(local: LocalPlayback, now: number, speed: number): number {
  if (local.paused || local.phase !== 'ready') return local.position;
  return clampPosition(local.position + (Math.max(0, now - local.sampledAt) / 1000) * speed, local.duration);
}

function correctedSpeed(base: number, correction: number): number {
  return Math.round(base * (1 + DRIFT_CORRECTION_RATIO * correction) * 10_000) / 10_000;
}

function nextCorrection(drift: number, current: -1 | 0 | 1): -1 | 0 | 1 {
  const wanted = drift > 0 ? -1 : 1;
  const threshold = current === wanted ? DRIFT_SETTLED_SECONDS : DRIFT_OK_SECONDS;
  return Math.abs(drift) > threshold ? wanted : 0;
}

type Step = {
  target: RoomState;
  local: LocalPlayback;
  context: ReconcileContext;
  memory: ReconcileMemory;
  expected: number;
};

export function reconcile(
  target: RoomState,
  local: LocalPlayback,
  previous: ReconcileMemory,
  context: ReconcileContext
): ReconcileResult {
  const memory = { ...previous };
  if (!context.attached) return detached(local, memory);
  if (!target.media) return stopped(memory);
  const expected = expectedPosition(target, context.hostNow);
  if (memory.mediaSeq !== target.mediaSeq) return loadMedia(target, target.media, expected);
  const action = nextAction({ target, local, context, memory, expected });
  return { action, memory };
}

function detached(local: LocalPlayback, memory: ReconcileMemory): ReconcileResult {
  memory.epoch = null;
  memory.alignedPosition = null;
  memory.correction = 0;
  return { action: local.loaded && !local.paused ? { type: 'pause' } : null, memory };
}

function stopped(memory: ReconcileMemory): ReconcileResult {
  if (memory.mediaSeq === null) return { action: null, memory };
  return { action: { type: 'stop' }, memory: { ...EMPTY_MEMORY } };
}

function loadMedia(target: RoomState, media: RoomMedia, position: number): ReconcileResult {
  return {
    action: { type: 'load', media, position },
    memory: {
      ...EMPTY_MEMORY,
      mediaSeq: target.mediaSeq,
      epoch: target.epoch,
      alignedPosition: target.playing ? null : target.position
    }
  };
}

function nextAction(step: Step): PlayerAction | null {
  const { local, target } = step;
  if ((local.phase !== 'ready' && local.phase !== 'buffering') || local.duration <= 0) return null;
  const alignment = alignEpoch(step);
  if (alignment) return alignment;
  if (!target.playing) return holdPosition(step);
  if (local.phase !== 'ready') return null;
  return local.paused ? startPlaying(step) : correctDrift(step);
}

function alignEpoch({ memory, target, local, expected }: Step): PlayerAction | null {
  if (memory.epoch === target.epoch) return null;
  memory.epoch = target.epoch;
  memory.alignedPosition = target.playing ? null : target.position;
  memory.correction = 0;
  if (!local.paused || Math.abs(local.position - expected) > PAUSED_ALIGN_SECONDS) {
    return { type: 'seek', position: expected, pause: !local.paused, settle: true };
  }
  return null;
}

function holdPosition(step: Step): PlayerAction | null {
  const { target, local, memory } = step;
  memory.correction = 0;
  if (!local.paused) return { type: 'pause' };
  if (!local.seeking && memory.alignedPosition !== target.position) {
    memory.alignedPosition = target.position;
    if (Math.abs(local.position - target.position) > PAUSED_ALIGN_SECONDS) {
      return { type: 'seek', position: target.position, pause: false, settle: false };
    }
  }
  return speedOrWait(step);
}

function startPlaying(step: Step): PlayerAction | null {
  const { memory, target, context } = step;
  memory.correction = 0;
  const speed = speedOrWait(step);
  if (speed || !context.ready) return speed;
  const scheduled = context.synced && target.hostTime > context.hostNow;
  return { type: 'play', at: scheduled ? context.now + (target.hostTime - context.hostNow) : null };
}

function correctDrift(step: Step): PlayerAction | null {
  const { memory, target, local, context, expected } = step;
  if (!context.correctDrift || !context.synced || local.seeking) {
    memory.correction = 0;
    return speedOrWait(step);
  }
  const position = extrapolatedPosition(local, context.now, memory.speed ?? target.speed);
  const drift = position - expected;
  if (Math.abs(drift) > DRIFT_HARD_SECONDS) return hardSeek(step);
  return adjustSpeed(step, drift);
}

function hardSeek(step: Step): PlayerAction | null {
  const { memory, context, expected } = step;
  memory.correction = 0;
  if (context.now - memory.hardSeekAt < HARD_SEEK_INTERVAL_MS) return speedOrWait(step);
  memory.hardSeekAt = context.now;
  return { type: 'seek', position: expected, pause: false, settle: false };
}

function adjustSpeed(step: Step, drift: number): PlayerAction | null {
  const { memory, context } = step;
  const correction = nextCorrection(drift, memory.correction);
  if (correction !== memory.correction && context.now - memory.correctedAt >= SPEED_CORRECTION_INTERVAL_MS) {
    memory.correction = correction;
    memory.correctedAt = context.now;
  }
  return speedOrWait(step);
}

function speedOrWait({ target, memory }: Step): PlayerAction | null {
  const speed = correctedSpeed(target.speed, memory.correction);
  if (memory.speed === speed) return null;
  memory.speed = speed;
  return { type: 'speed', speed };
}
