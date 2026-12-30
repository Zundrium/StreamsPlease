import type { TrailerPlaybackRequest } from '$lib/player/trailers/request';

export type TrailerPlaybackStatus =
  | 'searching'
  | 'ready'
  | 'buffering'
  | 'error'
  | 'closing';

export type TrailerPlaybackState = Omit<TrailerPlaybackRequest, 'viewport'> & {
  status: TrailerPlaybackStatus;
  error: string;
  paused: boolean;
  time: number;
  duration: number;
  volume: number;
  muted: boolean;
  mediaTitle?: string;
};

export interface TrailerPlayerDriver<TContext> {
  open: (request: TrailerPlaybackRequest) => TContext;
  prepare: (
    context: TContext,
    request: TrailerPlaybackRequest,
    initial: TrailerPlaybackState,
    cancelled: () => boolean
  ) => Promise<void>;
  load: (
    request: TrailerPlaybackRequest,
    initial: TrailerPlaybackState,
    cancelled: () => boolean,
    replacing: boolean
  ) => Promise<void>;
  abort: (context: TContext, mediaWasReplaced: boolean) => Promise<void>;
  teardown: (context: TContext, mediaWasReplaced: boolean) => Promise<void>;
  setPaused: (paused: boolean) => Promise<void>;
  seek: (time: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  setMuted: (muted: boolean) => Promise<void>;
}

export type TrailerPropertyName =
  | 'pause'
  | 'time-pos'
  | 'duration'
  | 'volume'
  | 'mute'
  | 'media-title'
  | 'paused-for-cache';

export type Sound = Pick<TrailerPlaybackState, 'volume' | 'muted'>;

export function initialTrailerState(request: TrailerPlaybackRequest, { volume, muted }: Sound): TrailerPlaybackState {
  const { viewport: _, ...media } = request;
  return { ...media, status: 'searching', error: '', paused: false, time: 0, duration: 0, volume, muted };
}

export function canControl(state: TrailerPlaybackState) {
  return state.status === 'ready' || state.status === 'buffering';
}

function nonNegativeNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

export function trailerProperty(
  state: TrailerPlaybackState, name: TrailerPropertyName, data: unknown
): Partial<TrailerPlaybackState> | undefined {
  switch (name) {
    case 'pause': return { paused: Boolean(data) };
    case 'time-pos': return { time: nonNegativeNumber(data) };
    case 'duration': return { duration: nonNegativeNumber(data) };
    case 'volume': return { volume: nonNegativeNumber(data) };
    case 'mute': return { muted: Boolean(data) };
    case 'media-title': return { mediaTitle: typeof data === 'string' ? data : undefined };
    case 'paused-for-cache':
      if (canControl(state)) return { status: data ? 'buffering' : 'ready' };
  }
}
