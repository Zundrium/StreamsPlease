import { normalizeSeriesBatch, validSeriesIds } from '$lib/catalog/series';
import type { BackendCall } from '$lib/backend/invoke';
import type { SeriesLinks } from '$lib/catalog/types';

const DEFAULT_MAX_CONCURRENT_REQUESTS = 4;
const DEFAULT_MAX_ENTRIES = 100;

export interface RequestLimits {
  maxConcurrentRequests?: number;
  maxEntries?: number;
}

interface RequestEntry<T> {
  promise: Promise<T>;
  expiresAt: number;
  touchedAt: number;
}

function boundedOption(value: number | undefined, fallback: number, maximum: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(1, Math.floor(value)));
}

export class RequestPool {
  private readonly now: () => number;
  private readonly requests = new Map<string, RequestEntry<unknown>>();
  private readonly queued: Array<() => void> = [];
  private readonly maxConcurrent: number;
  private readonly maxEntries: number;
  private active = 0;
  generation = 0;

  constructor(now: () => number, options: RequestLimits) {
    this.now = now;
    this.maxConcurrent = boundedOption(options.maxConcurrentRequests, DEFAULT_MAX_CONCURRENT_REQUESTS, 16);
    this.maxEntries = boundedOption(options.maxEntries, DEFAULT_MAX_ENTRIES, 200);
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active += 1;
        void Promise.resolve().then(operation).then(resolve, reject).finally(() => {
          this.active -= 1;
          this.queued.shift()?.();
        });
      };
      if (this.active < this.maxConcurrent) start();
      else this.queued.push(start);
    });
  }

  clear(): void {
    this.generation += 1;
    this.requests.clear();
  }

  private trim(): void {
    if (this.requests.size <= this.maxEntries) return;
    const removable = [...this.requests.entries()]
      .filter(([, entry]) => entry.expiresAt !== Number.POSITIVE_INFINITY)
      .sort(([, left], [, right]) => left.touchedAt - right.touchedAt);
    for (const [key] of removable) {
      if (this.requests.size <= this.maxEntries) break;
      this.requests.delete(key);
    }
  }

  request<T>(key: string, ttlMs: number, operation: () => Promise<T>): Promise<T> {
    const requestedAt = this.now();
    const existing = this.requests.get(key) as RequestEntry<T> | undefined;
    if (existing && existing.expiresAt > requestedAt) {
      existing.touchedAt = requestedAt;
      return existing.promise;
    }
    if (existing) this.requests.delete(key);
    const entry = this.start(key, operation, requestedAt, ttlMs);
    this.requests.set(key, entry);
    this.trim();
    return entry.promise;
  }

  private start<T>(key: string, operation: () => Promise<T>, touchedAt: number, ttlMs: number): RequestEntry<T> {
    const entry: RequestEntry<T> = {
      touchedAt,
      expiresAt: Number.POSITIVE_INFINITY,
      promise: this.run(operation).then(
        (value) => this.complete(entry, value, ttlMs),
        (reason: unknown) => {
          if (this.requests.get(key) === entry) this.requests.delete(key);
          throw reason;
        }
      )
    };
    return entry;
  }

  private complete<T>(entry: RequestEntry<T>, value: T, ttlMs: number): T {
    entry.expiresAt = this.now() + ttlMs;
    entry.touchedAt = this.now();
    this.trim();
    return value;
  }
}

export class SeriesLinkCache {
  private readonly call: BackendCall;
  private readonly pool: RequestPool;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly cache = new Map<number, { links: SeriesLinks; expiresAt: number }>();

  constructor(call: BackendCall, pool: RequestPool, now: () => number, options: RequestLimits) {
    this.call = call;
    this.pool = pool;
    this.now = now;
    this.maxEntries = boundedOption(options.maxEntries, DEFAULT_MAX_ENTRIES, 200);
  }

  readonly load = async (ids: number[]): Promise<SeriesLinks[]> => {
    if (!validSeriesIds(ids)) throw new Error('Invalid series timeline IDs.');
    const found = new Map<number, SeriesLinks>();
    for (const id of ids) {
      const cached = this.cache.get(id);
      if (cached && cached.expiresAt > this.now()) found.set(id, cached.links);
    }
    const missing = ids.filter((id) => !found.has(id)).sort((a, b) => a - b);
    if (missing.length) {
      const rows = await this.pool.request(`series:${missing.join(',')}`, 0, () => this.fetch(missing));
      for (const [id, links] of rows) found.set(id, links);
    }
    return ids.flatMap((id) => found.get(id) ?? []);
  };

  private async fetch(ids: number[]) {
    const raw: unknown = await this.call('catalog_series_links', { ids });
    const rows = normalizeSeriesBatch(raw, ids);
    const expiresAt = this.now() + 5 * 60 * 1000;
    for (const [id, links] of rows) {
      this.cache.delete(id);
      this.cache.set(id, { links, expiresAt });
    }
    while (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value!);
    return rows;
  }
}
