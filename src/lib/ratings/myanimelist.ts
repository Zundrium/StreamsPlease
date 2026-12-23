import type { BackendCall } from '$lib/backend';
import { isRecord } from '$lib/catalog/guards';
import { cleanRating, listStatus, MAX_RATINGS, validRatingId, validScore } from '$lib/ratings/model';
import type { MalRating, RatingMapping } from '$lib/types';

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_MAPPING_BATCH = 200;

export async function readRatingXml(file: Blob): Promise<string> {
  if (!file.size || file.size > MAX_FILE_BYTES) throw new Error('Choose a non-empty list up to 32 MiB.');
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const stream = header[0] === 0x1f && header[1] === 0x8b
    ? file.stream().pipeThrough(new DecompressionStream('gzip')) : file.stream();
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  const chunks: string[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error('The uncompressed list exceeds 32 MiB.');
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } catch (reason) {
    if (bytes > MAX_FILE_BYTES) throw reason;
    throw new Error('The selected file could not be read as XML or compressed XML.');
  } finally {
    reader.releaseLock();
  }
  const xml = chunks.join('');
  if (/<!\s*(?:doctype|entity)\b/i.test(xml)) throw new Error('Lists with XML document type or entity declarations are unsupported.');
  return xml;
}

function count(value?: string): number {
  return value && /^\d{1,5}$/.test(value) ? Number(value) : 0;
}

export function parseRatingFields(fields: ReadonlyMap<string, string>): MalRating | undefined {
  const id = fields.get('series_animedb_id') ?? '';
  const score = fields.get('my_score') ?? '';
  if (!/^\d{1,10}$/.test(id) || !validRatingId(Number(id)) || !/^\d{1,2}$/.test(score) || !validScore(Number(score))) return;
  const malId = Number(id);
  const rating = cleanRating({ malId, title: fields.get('series_title') || 'MyAnimeList #' + malId, score: Number(score) });
  if (!rating) return;
  const episodes = count(fields.get('series_episodes'));
  const watched = count(fields.get('my_watched_episodes'));
  const status = listStatus(fields.get('my_status')) ?? (watched ? 'Watching' : 'Plan to Watch');
  return { malId, score: rating.score, title: rating.title, episodes, watched, listStatus: status };
}

export async function readMalRatings(file: Blob) {
  const xml = await readRatingXml(file);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  if (root.localName !== 'myanimelist' || document.querySelector('parsererror') || root.querySelector('manga') ||
    root.querySelector('myinfo > user_export_type')?.textContent?.trim() === '2') {
    throw new Error('Choose the anime list XML or XML.gz from MyAnimeList.');
  }
  const rows: MalRating[] = [];
  let skipped = 0;
  for (const anime of root.children) {
    if (anime.localName !== 'anime') continue;
    if (rows.length + skipped >= MAX_RATINGS) throw new Error('Choose a list with up to 10,000 anime entries.');
    const fields = new Map<string, string>();
    let invalid = false;
    for (const field of anime.children) {
      if (!['series_animedb_id', 'series_title', 'series_episodes', 'my_score', 'my_watched_episodes', 'my_status'].includes(field.localName)) continue;
      if (field.childElementCount || fields.has(field.localName)) invalid = true;
      fields.set(field.localName, field.textContent?.trim() ?? '');
    }
    const row = !invalid && parseRatingFields(fields);
    if (row) rows.push(row);
    else skipped++;
  }
  if (!rows.length) throw new Error('No anime ratings from 1 to 10 were found in this list.');
  return { rows, skipped };
}

export async function resolveRatingIds(
  call: BackendCall, source: 'myanimelist' | 'anilist', values: number[],
  isCurrent: () => boolean = () => true, timeoutMs = 8000
): Promise<RatingMapping[]> {
  const ids = [...new Set(values.filter(validRatingId))];
  const mappings: RatingMapping[] = [];
  const deadline = performance.now() + timeoutMs;
  for (let offset = 0; offset < ids.length && isCurrent(); offset += MAX_MAPPING_BATCH) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    const batch = ids.slice(offset, offset + MAX_MAPPING_BATCH);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result: unknown = await Promise.race([
        call('rating_mappings', { source, ids: batch }),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), remaining); })
      ]);
      if (!Array.isArray(result) || result.length > batch.length) break;
      for (const item of result) {
        if (!isRecord(item) || !validRatingId(item.anilistId) || !validRatingId(item.malId)) continue;
        if (!batch.includes(source === 'myanimelist' ? item.malId : item.anilistId)) continue;
        mappings.push({ anilistId: item.anilistId, malId: item.malId });
      }
    } catch {
      break;
    } finally {
      clearTimeout(timer);
    }
  }
  return mappings;
}
