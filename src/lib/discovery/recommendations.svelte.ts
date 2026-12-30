import { Generation } from '$lib/async/generation';
import { errorMessage } from '$lib/shared/errors';
import { recommendationSeedIds } from '$lib/discovery/recommendations';
import type { CatalogSearchResponse } from '$lib/catalog/providers';
import type { LibraryEntry } from '$lib/library/types';

type Loader = (ids: number[]) => Promise<CatalogSearchResponse>;

class RecommendationDiscovery {
  active = $state(false);
  seedIds = $state<number[]>([]);
  catalog = $state<CatalogSearchResponse | null>(null);
  loading = $state(false);
  error = $state('');
  private readonly generation = new Generation();
  private readonly loadRecommendations: Loader;
  private disposed = false;

  constructor(loadRecommendations: Loader) {
    this.loadRecommendations = loadRecommendations;
  }

  readonly refresh = async (entries: LibraryEntry[]): Promise<CatalogSearchResponse | null> => {
    if (this.disposed || !this.active) return null;
    const token = this.generation.next();
    const seeds = recommendationSeedIds(entries);
    this.seedIds = seeds;
    this.catalog = null;
    this.error = '';
    this.loading = seeds.length > 0;
    return seeds.length ? this.load(seeds, token) : null;
  };

  private async load(seeds: number[], token: number): Promise<CatalogSearchResponse | null> {
    try {
      const response = await this.loadRecommendations([...seeds]);
      if (!this.generation.isCurrent(token)) return null;
      this.catalog = response;
      return response;
    } catch (reason) {
      if (this.generation.isCurrent(token)) this.error = errorMessage(reason);
      return null;
    } finally {
      if (this.generation.isCurrent(token)) this.loading = false;
    }
  }

  readonly enter = (entries: LibraryEntry[]): Promise<CatalogSearchResponse | null> => {
    if (this.disposed || this.active) return Promise.resolve(this.catalog);
    this.active = true;
    return this.refresh(entries);
  };

  readonly leave = (): void => {
    if (!this.active) return;
    this.active = false;
    this.generation.next();
    this.seedIds = [];
    this.catalog = null;
    this.loading = false;
    this.error = '';
  };

  readonly dispose = (): void => {
    if (this.disposed) return;
    this.leave();
    this.disposed = true;
    this.generation.next();
  };
}

export function createRecommendationDiscovery(loadRecommendations: Loader): Readonly<RecommendationDiscovery> {
  return new RecommendationDiscovery(loadRecommendations);
}
