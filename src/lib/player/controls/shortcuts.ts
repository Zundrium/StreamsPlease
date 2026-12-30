export type PlayerShortcut =
  | 'close-room-panel'
  | 'exit-fullscreen'
  | 'close-trailer'
  | 'toggle-playback'
  | 'seek-backward'
  | 'seek-forward'
  | 'toggle-mute'
  | 'toggle-fullscreen';

export type ShortcutKey = {
  key: string;
  code: string;
  fromEditable: boolean;
};

export type ShortcutContext = {
  roomPanelOpen: boolean;
  fullscreen: boolean;
  trailerOpen: boolean;
  episodeLoaded: boolean;
};

const MEDIA_KEYS: Record<string, PlayerShortcut> = {
  Space: 'toggle-playback',
  ArrowLeft: 'seek-backward',
  ArrowRight: 'seek-forward'
};

const LETTER_KEYS: Record<string, PlayerShortcut> = {
  m: 'toggle-mute',
  f: 'toggle-fullscreen'
};

export function resolvePlayerShortcut(
  input: ShortcutKey,
  context: ShortcutContext
): PlayerShortcut | null {
  if (context.roomPanelOpen) return input.key === 'Escape' ? 'close-room-panel' : null;
  if (input.key === 'Escape') {
    if (context.fullscreen) return 'exit-fullscreen';
    if (context.trailerOpen) return 'close-trailer';
  }
  if (input.fromEditable || (!context.trailerOpen && !context.episodeLoaded)) return null;
  return MEDIA_KEYS[input.code] ?? LETTER_KEYS[input.key.toLowerCase()] ?? null;
}
