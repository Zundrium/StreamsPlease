import { normalizeChapters } from '$lib/player/episodes/segments';
import type { MpvTrack } from '$lib/player/mpv/tracks';

export const PREVIEW_DURATION = 888;

export function previewTracks(): MpvTrack[] {
  return [
    { id: 1, type: 'video', codec: 'h264', selected: true },
    { id: 2, type: 'audio', lang: 'jpn', title: 'Japanese', codec: 'aac', selected: true },
    { id: 3, type: 'audio', lang: 'eng', title: 'English', codec: 'aac' },
    { id: 4, type: 'sub', lang: 'eng', title: 'English • ASS', codec: 'ass', selected: true },
    { id: 5, type: 'sub', lang: 'nld', title: 'Dutch', codec: 'ass' }
  ];
}

export function previewChapters(episode?: string) {
  return Number(episode) === 1 ? normalizeChapters([
    { time: 0, title: 'OP' }, { time: 90, title: 'Part A' },
    { time: 774, title: 'ED' }, { time: 864, title: 'Epilogue' }
  ]) : [];
}
