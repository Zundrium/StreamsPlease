import {
  LARGE_FILE_BUFFER_SECONDS,
  LARGE_FILE_BYTES,
  READY_BUFFER_SECONDS,
  type GuestStatus,
  type Participant,
  type ParticipantPhase,
  type RoomStage,
  type RoomState
} from '$lib/room/protocol';
import type { LocalPlayback } from '$lib/room/playback-plan';
import type { Phase } from '$lib/player/types';

export type ReadinessInput = {
  attached: boolean;
  hasMedia: boolean;
  settled: boolean;
  phase: Phase;
  seeking: boolean;
  downloaded: boolean;
  bufferedAhead: number | null;
  position: number;
  duration: number;
  bufferTarget: number;
};

const BUFFER_TOLERANCE_SECONDS = 0.25;

export function isLargeFile(bytes: number): boolean {
  return bytes > LARGE_FILE_BYTES;
}

// Past the start, five minutes may only arrive after everything before it has downloaded.
export function bufferTarget({ stage, position }: Pick<RoomState, 'stage' | 'position'>, fileBytes: number): number {
  const fromStart = stage !== 'started' && position === 0;
  return fromStart && isLargeFile(fileBytes) ? LARGE_FILE_BUFFER_SECONDS : READY_BUFFER_SECONDS;
}

export function participantLabel(person: Participant, stage: RoomStage | undefined): string {
  switch (person.phase) {
    case 'loading':
      return person.progress === null ? 'Loading' : `Loading ${Math.round(person.progress * 100)}%`;
    case 'ready':
      return stage !== 'started' && !person.confirmed ? 'Loaded' : 'Ready';
    case 'idle':
      return 'Idle';
    case 'away':
      return 'Away';
    case 'error':
      return 'Error';
  }
}

function requiredBuffer(input: ReadinessInput): number {
  if (input.duration <= 0) return input.bufferTarget;
  return Math.min(input.bufferTarget, Math.max(0, input.duration - input.position));
}

export function participantPhase(input: ReadinessInput, previous: ParticipantPhase): ParticipantPhase {
  if (!input.attached) return 'away';
  if (input.phase === 'error') return 'error';
  if (!input.hasMedia) return 'idle';
  if (!input.settled || input.phase !== 'ready') return 'loading';
  if (previous === 'ready') return 'ready';
  if (input.seeking) return 'loading';
  if (input.downloaded || input.bufferedAhead === null) return 'ready';
  return input.bufferedAhead + BUFFER_TOLERANCE_SECONDS >= requiredBuffer(input) ? 'ready' : 'loading';
}

export function loadingProgress(input: ReadinessInput): number | null {
  const required = requiredBuffer(input);
  if (!input.settled || input.downloaded || input.bufferedAhead === null || required <= 0) return null;
  return Math.round(Math.max(0, Math.min(1, input.bufferedAhead / required)) * 100) / 100;
}

export class ReadinessTracker {
  private epoch = -1;
  private phase: ParticipantPhase = 'loading';
  private confirmed = false;

  forPlayback(state: RoomState, local: LocalPlayback, settled: boolean, attached: boolean): GuestStatus {
    const { phase, seeking, downloaded, bufferedAhead, position, duration } = local;
    const status = this.update(state.epoch, {
      attached, hasMedia: state.media !== null, settled,
      phase, seeking, downloaded, bufferedAhead, position, duration,
      bufferTarget: bufferTarget(state, local.fileBytes)
    });
    const preparing = state.stage !== 'started' && (status.phase === 'loading' || status.phase === 'ready');
    if (preparing && settled && local.loaded && local.transfer) status.transfer = local.transfer;
    return status;
  }

  update(epoch: number, input: ReadinessInput): GuestStatus {
    const previous = epoch === this.epoch ? this.phase : 'loading';
    if (epoch !== this.epoch) this.confirmed = false;
    this.epoch = epoch;
    this.phase = participantPhase(input, previous);
    return {
      epoch,
      phase: this.phase,
      progress: this.phase === 'loading' ? loadingProgress(input) : null,
      confirmed: this.confirmed
    };
  }

  confirm(): boolean {
    if (this.phase !== 'ready' || this.confirmed) return false;
    this.confirmed = true;
    return true;
  }
}
