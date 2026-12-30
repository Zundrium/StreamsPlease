import { isRecord } from '$lib/shared/guards';
import type { EpisodePlaybackRequest, EpisodeSegment } from '$lib/player/types';

export type EpisodeChapter = { time: number; kind?: EpisodeSegment['kind'] };
export type SegmentEpisode = Pick<EpisodePlaybackRequest, 'anilistId' | 'episode'>;

function chapterKind(title: unknown): EpisodeSegment['kind'] | undefined {
  if (typeof title !== 'string' || title.length > 256) return;
  const name = title.normalize('NFKC').trim()
    .replace(/^(?:chapter\s*)?\d+\s*[-.:]\s*/i, '')
    .split(/\s*:\s*|\s+[-–—]\s+/, 1)[0].trim();
  if (/^(?:op|opening|intro|オープニング)(?:\s+(?:theme|song|credits))?\s*\d*$/i.test(name)) return 'opening';
  if (/^(?:ed|ending|outro|end credits|credits|エンディング)(?:\s+(?:theme|song|credits))?\s*\d*$/i.test(name)) return 'ending';
}

export function normalizeChapters(value: unknown): EpisodeChapter[] {
  if (!Array.isArray(value) || value.length > 512) return [];
  const chapters: EpisodeChapter[] = [];
  let last = -1;
  for (const chapter of value) {
    if (!isRecord(chapter) || typeof chapter.time !== 'number' || !Number.isFinite(chapter.time) ||
      chapter.time < 0 || chapter.time <= last || chapter.time > 86_400) return [];
    chapters.push({ time: chapter.time, kind: chapterKind(chapter.title) });
    last = chapter.time;
  }
  return chapters;
}

function validSegment(value: unknown, duration: number): value is EpisodeSegment {
  if (!isRecord(value)) return false;
  const { kind, start, end } = value;
  return (kind === 'opening' || kind === 'ending') &&
    typeof start === 'number' && typeof end === 'number' && Number.isFinite(duration) &&
    start >= 0 && end <= duration && end - start >= 5 && end - start <= Math.min(300, duration / 2);
}

export function chapterSegments(chapters: readonly EpisodeChapter[], duration: number): EpisodeSegment[] {
  const segments: EpisodeSegment[] = [];
  for (const [index, { kind, time }] of chapters.entries()) {
    if (!kind || segments.some((segment) => segment.kind === kind)) continue;
    const next = chapters[index + 1];
    if (!next && kind === 'opening') continue;
    const segment = { kind, start: time, end: next?.time ?? duration };
    if (validSegment(segment, duration)) segments.push(segment);
  }
  if (segments.length === 2 && segments[0].kind !== 'opening') return [];
  return segments;
}

export function segmentRequest(
  enabled: boolean, series: SegmentEpisode, duration: number, embedded: readonly EpisodeSegment[]
) {
  const { anilistId, episode } = series;
  if (!enabled || embedded.length === 2 || !anilistId || !Number.isSafeInteger(anilistId) ||
    anilistId < 1 || anilistId > 2_147_483_647 || !/^\d{1,5}$/.test(episode) || Number(episode) < 1 ||
    !Number.isFinite(duration) || duration < 1 || duration > 86_400) return;
  return { anilistId, episode: Number(episode), duration: Math.round(duration) };
}

function onlineSegment(raw: unknown, duration: number) {
  const item = isRecord(raw) && typeof raw.end === 'number' && raw.end > duration && raw.end <= Math.round(duration)
    ? { ...raw, end: duration }
    : raw;
  return validSegment(item, duration) ? item : undefined;
}

function segmentsAgree(left: EpisodeSegment, right: EpisodeSegment) {
  return Math.abs(left.start - right.start) <= 10 && Math.abs(left.end - right.end) <= 10;
}

export function mergeEpisodeSegments(embedded: EpisodeSegment[], online: unknown, duration: number): EpisodeSegment[] {
  if (!Array.isArray(online) || online.length > 2 || !online.length) return embedded;
  const combined = [...embedded];
  for (const raw of online) {
    const item = onlineSegment(raw, duration);
    if (!item) continue;
    const existing = combined.find(({ kind }) => kind === item.kind);
    if (existing && !segmentsAgree(existing, item)) return embedded;
    if (!existing) combined.push(item);
  }
  combined.sort((a, b) => a.start - b.start);
  if (combined.length === 2 && (combined[0].kind !== 'opening' || combined[0].end > combined[1].start)) return embedded;
  return combined;
}

export function introSkipTarget(time: number, segments: readonly EpisodeSegment[]): number | undefined {
  return segments.find(({ kind, start, end }) => kind === 'opening' && start <= time && time < end)?.end;
}

const NEXT_EPISODE_FALLBACK_SECONDS = 80;

export function nextEpisodeAvailable(
  time: number, duration: number, ending: EpisodeSegment | undefined, pending: boolean
): boolean {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0 || time <= 0) return false;
  if (ending?.kind === 'ending') return time >= ending.start;
  return time >= duration || (!pending && duration - time <= NEXT_EPISODE_FALLBACK_SECONDS);
}
