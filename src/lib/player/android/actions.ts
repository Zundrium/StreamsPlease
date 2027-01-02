export type MobileAction =
  | { type: 'init'; language: string; hdr?: boolean }
  | { type: 'destroy' | 'stop' | 'path' | 'position' | 'buffering' | 'background' }
  | { type: 'load'; url: string; start: number }
  | { type: 'seek'; seconds: number }
  | { type: 'pause' | 'mute' | 'fullscreen' | 'awake' | 'backdrop'; value: boolean }
  | { type: 'speed' | 'volume'; value: number }
  | { type: 'audio' | 'subtitles' | 'language'; value: string }
  | { type: 'viewport'; top: number; bottom: number; left: number; right: number };
