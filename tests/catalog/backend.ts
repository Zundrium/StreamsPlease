import assert from 'node:assert/strict';
import type { BackendArgs, BackendCall } from '$lib/backend/command-contract';
import type { CatalogProvider, CatalogRequest } from '$lib/catalog/providers';

export type CatalogArguments = BackendArgs<'catalog_request'>;
type Handler = (provider: string, request: CatalogRequest, args: CatalogArguments) => unknown;

export const providers: CatalogProvider[] = [
  { id: 'anilist', label: 'AniList', capabilities: ['search', 'season'] },
  { id: 'jikan', label: 'Jikan', capabilities: ['search', 'season'] }
];

export const official: CatalogProvider = {
  id: 'myanimelist', label: 'MyAnimeList', capabilities: ['search']
};

export const officialAndJikan: CatalogProvider[] = [
  official,
  { id: 'jikan', label: 'MyAnimeList (Jikan)', capabilities: ['search'] }
];

export const searchProviders: CatalogProvider[] = [
  { id: 'anilist', label: 'AniList', capabilities: ['search'] },
  { id: 'jikan', label: 'Jikan', capabilities: ['search'] },
  { id: 'kitsu', label: 'Kitsu', capabilities: ['search'] }
];

export function backend(handler: Handler, registry = providers): BackendCall {
  return async <T>(name: string, args?: Record<string, unknown>): Promise<T> => {
    if (name === 'catalog_providers') return registry as T;
    assert.equal(name, 'catalog_request');
    assert.ok(args);
    const input = args as CatalogArguments;
    return await handler(input.provider, input.request, input) as T;
  };
}
