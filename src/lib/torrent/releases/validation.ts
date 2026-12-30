import { isRecord } from '$lib/shared/guards';
import type { SearchRelease } from '$lib/torrent/types';

export const FULL_FEED = 75;
const MAX_RELEASES = 200;
const MAX_MAGNET_LENGTH = 8192;

export function validTorrentId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
}

function validMagnet(value: unknown, infoHash: string): value is string {
  const start = `magnet:?xt=urn:btih:${infoHash}`.toLowerCase();
  return boundedText(value, MAX_MAGNET_LENGTH) && (value.toLowerCase() === start || value.toLowerCase().startsWith(`${start}&`));
}

function normalizedRelease(item: unknown): SearchRelease | undefined {
  if (!isRecord(item) || !boundedText(item.title, 768) || !item.title.trim()
    || typeof item.infoHash !== 'string' || !/^[0-9a-f]{40}$/i.test(item.infoHash)
    || !validMagnet(item.magnet, item.infoHash)
    || !boundedText(item.publishedAt, 64)
    || typeof item.seeders !== 'number' || !Number.isSafeInteger(item.seeders) || item.seeders < 0
    || typeof item.trusted !== 'boolean' || typeof item.remake !== 'boolean') return;
  return {
    title: item.title.trim(), infoHash: item.infoHash.toLowerCase(), magnet: item.magnet, publishedAt: item.publishedAt,
    ...(validTorrentId(item.torrentId) ? { torrentId: item.torrentId } : {}),
    seeders: item.seeders, trusted: item.trusted, remake: item.remake
  };
}

export function normalizeSearchReleases(value: unknown): SearchRelease[] {
  if (!Array.isArray(value) || value.length > MAX_RELEASES) throw new Error('The source returned an invalid release list.');
  const unique = new Map<string, SearchRelease>();
  for (const item of value) {
    const release = normalizedRelease(item);
    if (release && !unique.has(release.infoHash)) unique.set(release.infoHash, release);
  }
  return [...unique.values()];
}
