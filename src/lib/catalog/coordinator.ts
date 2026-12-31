import type { BackendCall } from '$lib/backend/invoke';
import type { CatalogCacheOptions } from '$lib/catalog/cache';
import { createCatalogResultCache, type SavedCatalogResult } from '$lib/catalog/result-cache';
import { normalizeMyAnimeListClientId } from '$lib/settings/preferences';
import {
  catalogRequestKey, normalizeCatalogProviders, normalizeCatalogResponse, requestCategory, validCatalogRequest,
  type CatalogProvider, type CatalogProvenance, type CatalogRequest
} from '$lib/catalog/providers';
import { currentSeason, seasonOrdinal } from '$lib/catalog/presentation';
import { errorMessage } from '$lib/shared/errors';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const FAILURE_COOLDOWN = MINUTE;
const FALLBACK_MAX_FRESH_AGE = 5 * MINUTE;

interface CatalogResult extends SavedCatalogResult {
  provenance: CatalogProvenance;
  cacheWarning?: string;
}

interface Failure {
  until: number;
  label: string;
  message: string;
}

interface Lookup {
  request: CatalogRequest;
  order: readonly string[];
  clientId?: string;
  configuration: number;
  failures: Failure[];
}

interface Attempt extends Lookup {
  provider: CatalogProvider;
  secondary: boolean;
}

function orderProviders(available: CatalogProvider[], order: readonly string[]): CatalogProvider[] {
  if (!order.length) return available;
  const selected = [...new Set(order)];
  const byId = new Map(available.map((provider) => [provider.id, provider]));
  return [
    ...selected.flatMap((id) => byId.get(id) ?? []),
    ...available.filter((provider) => !selected.includes(provider.id))
  ];
}

function freshAge(request: CatalogRequest, now: () => number): number {
  if (request.kind !== 'season') return 5 * MINUTE;
  const current = currentSeason(new Date(now()));
  const delta = seasonOrdinal(request.season, request.year) - seasonOrdinal(current.season, current.year);
  return delta === 0 ? 15 * MINUTE : delta < 0 ? 7 * DAY : 60 * MINUTE;
}

function needsPosterMetadata({ provider, request }: Attempt, saved: SavedCatalogResult): boolean {
  const items = saved.data.items;
  return provider.id === 'anilist' && request.kind === 'season' && items.length > 0
    && items.every((item) => item.genres === undefined && item.description === undefined);
}

function warningsFor(attempt: Attempt, saved: SavedCatalogResult, mode: CatalogProvenance['cache']): string[] {
  const warnings = [...saved.data.warnings];
  const { failures, provider, secondary } = attempt;
  if (failures.length) {
    const causes = failures.map(({ message }) => message.replace(/[.!?]+$/, '')).join('; ');
    warnings.unshift(`Catalog refresh failed: ${causes}.`);
  }
  if (mode === 'stale') warnings.push('Showing saved catalog data.');
  else if (secondary) warnings.push(`Using ${provider.label} as an alternative catalog source; coverage may differ.`);
  return warnings;
}

function result(attempt: Attempt, saved: SavedCatalogResult, mode: CatalogProvenance['cache']): CatalogResult {
  const { provider, failures } = attempt;
  const warnings = warningsFor(attempt, saved, mode);
  const failedProviders = [...new Set(failures.map(({ label }) => label))];
  return {
    ...saved,
    provenance: {
      provider: provider.id, label: provider.label, fetchedAt: saved.savedAt, cache: mode,
      ...(failedProviders.length ? { failedProviders } : {})
    },
    ...(warnings.length ? { cacheWarning: warnings.join(' ') } : {})
  };
}

function nativeRequest(request: CatalogRequest): CatalogRequest {
  return request.kind === 'search' ? { kind: 'search', query: request.query } : request;
}

class CatalogCoordinator {
  private readonly call: BackendCall;
  private readonly now: () => number;
  private readonly cache: ReturnType<typeof createCatalogResultCache>;
  private readonly failures = new Map<string, Failure>();
  private readonly pending = new Map<string, Promise<CatalogResult>>();
  private registry?: Promise<CatalogProvider[]>;
  private clientId?: string;
  private configuration = 0;

  constructor(call: BackendCall, options: CatalogCacheOptions) {
    this.call = call;
    this.now = options.now ?? Date.now;
    this.cache = createCatalogResultCache(options);
  }

  private providers(): Promise<CatalogProvider[]> {
    this.registry ??= Promise.resolve().then(() => this.call('catalog_providers')).then((value) => {
      const providers = normalizeCatalogProviders(value);
      if (!providers) throw new Error('The catalog provider registry is invalid.');
      return providers;
    }).catch((error: unknown) => {
      this.registry = undefined;
      throw error;
    });
    return this.registry;
  }

  private async available({ request, clientId, order }: Lookup): Promise<CatalogProvider[]> {
    const category = requestCategory(request);
    const providers = (await this.providers()).filter((provider) =>
      (provider.category ?? 'anime') === category && provider.capabilities.includes(request.kind) && (provider.id !== 'myanimelist' || Boolean(clientId)));
    if (!providers.length) throw new Error(`No catalog provider supports ${request.kind}.`);
    return orderProviders(providers, order);
  }

  private async resolve(lookup: Lookup): Promise<CatalogResult> {
    const available = await this.available(lookup);
    for (const [index, provider] of available.entries()) {
      const response = await this.attempt({ ...lookup, provider, secondary: index > 0 });
      if (response) return response;
    }
    const causes = lookup.failures.map(({ message }) => message).join(' ');
    throw new Error(`Catalog providers are unavailable. ${causes}`);
  }

  private async attempt(attempt: Attempt): Promise<CatalogResult | undefined> {
    const { provider, request, secondary } = attempt;
    const age = freshAge(request, this.now);
    const fresh = this.cache.load(provider.id, request, secondary ? Math.min(age, FALLBACK_MAX_FRESH_AGE) : age);
    if (fresh && !needsPosterMetadata(attempt, fresh)) return result(attempt, fresh, 'fresh');
    const failure = this.isCurrent(attempt) ? this.failures.get(provider.id) : undefined;
    if (failure && failure.until > this.now()) attempt.failures.push(failure);
    else {
      const response = await this.refresh(attempt);
      if (response) return response;
    }
    const stale = this.cache.load(provider.id, request, request.kind === 'season' ? 90 * DAY : 30 * DAY);
    return stale && result(attempt, stale, 'stale');
  }

  private isCurrent({ provider, configuration }: Attempt): boolean {
    return provider.id !== 'myanimelist' || configuration === this.configuration;
  }

  private async refresh(attempt: Attempt): Promise<CatalogResult | undefined> {
    try {
      const data = await this.fetch(attempt);
      if (this.isCurrent(attempt)) this.failures.delete(attempt.provider.id);
      return result(attempt, this.cache.save(attempt.request, data), 'none');
    } catch (reason) {
      const { id, label } = attempt.provider;
      const message = `${label}: ${errorMessage(reason)}`;
      const failure = { until: this.now() + FAILURE_COOLDOWN, label, message };
      if (this.isCurrent(attempt)) this.failures.set(id, failure);
      attempt.failures.push(failure);
    }
  }

  private async fetch({ provider, request, clientId }: Attempt) {
    const raw = await this.call('catalog_request', {
      provider: provider.id,
      request: nativeRequest(request),
      ...(provider.id === 'myanimelist' ? { myAnimeListClientId: clientId } : {})
    });
    const data = normalizeCatalogResponse(raw, provider.id, request);
    if (!data) throw new Error('Invalid catalog response.');
    return data;
  }

  private configure(value: string | undefined): void {
    const clientId = normalizeMyAnimeListClientId(value);
    if (clientId === this.clientId) return;
    this.clientId = clientId;
    this.configuration += 1;
    this.failures.delete('myanimelist');
  }

  readonly load = (request: CatalogRequest, order: readonly string[] = [], configuredId?: string): Promise<CatalogResult> => {
    if (!validCatalogRequest(request)) return Promise.reject(new Error('Invalid catalog request.'));
    this.configure(configuredId);
    const { clientId, configuration } = this;
    const key = `${catalogRequestKey(request)}\u0000${JSON.stringify(order)}\u0000mal:${configuration}`;
    const existing = this.pending.get(key);
    if (existing) return existing;
    const promise = this.resolve({ request, order, clientId, configuration, failures: [] }).finally(() => {
      if (this.pending.get(key) === promise) this.pending.delete(key);
    });
    this.pending.set(key, promise);
    return promise;
  };
}

export function createCatalogCoordinator(call: BackendCall, options: CatalogCacheOptions = {}) {
  const coordinator = new CatalogCoordinator(call, options);
  return { load: coordinator.load };
}
