import { isRecord } from '$lib/shared/guards';

export interface MpvTrack {
  id: number;
  type: 'video' | 'audio' | 'sub';
  lang?: string;
  title?: string;
  codec?: string;
  selected?: boolean;
  external?: boolean;
}

export function selectedTracks(tracks: MpvTrack[], property: 'sid' | 'aid', choice: number | 'no') {
  const type = property === 'sid' ? 'sub' : 'audio';
  return tracks.map(track => track.type === type ? { ...track, selected: track.id === choice } : track);
}

function trackMetadata(source: Record<string, unknown>) {
  return {
    lang: typeof source.lang === 'string' ? source.lang : undefined,
    title: typeof source.title === 'string' ? source.title : undefined,
    codec: typeof source.codec === 'string' ? source.codec : undefined,
    selected: Boolean(source.selected),
    external: Boolean(source.external)
  };
}

function observedTrack(source: unknown): MpvTrack[] {
  if (!isRecord(source)) return [];
  const { type } = source;
  if (type !== 'video' && type !== 'audio' && type !== 'sub') return [];
  const id = Number(source.id);
  if (!Number.isSafeInteger(id) || id <= 0) return [];
  return [{ id, type, ...trackMetadata(source) }];
}

export function normalizeTracks(value: unknown): MpvTrack[] {
  return Array.isArray(value) ? value.flatMap(observedTrack) : [];
}
