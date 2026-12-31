import { Generation } from '$lib/async/generation';
import { POPULAR_PAGE, type PopularFilter } from '$lib/catalog/client';
import { normalizeCatalogTitle } from '$lib/catalog/matching';
import type { CatalogMedia } from '$lib/catalog/types';
import { errorMessage } from '$lib/shared/errors';

export type LoadPopular = (filter: PopularFilter, skip: number) => Promise<CatalogMedia[]>;

const MAX_SKIP = 1_000;
const MOVIE_GENRES = [
  'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy',
  'History', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western'
];
const SERIES_GENRES = ['Reality-TV', 'Talk-Show', 'Game-Show'];

export class PopularTitles {
  private readonly loadPage: LoadPopular;
  private readonly requests = new Generation();
  private skip = 0;
  series = $state(false);
  genre = $state('');
  query = $state('');
  items = $state.raw<CatalogMedia[]>([]);
  loading = $state(false);
  more = $state(false);
  error = $state('');
  readonly genres = $derived(this.series ? [...MOVIE_GENRES, ...SERIES_GENRES] : MOVIE_GENRES);
  readonly filtered = $derived.by(() => {
    const term = normalizeCatalogTitle(this.query);
    return term ? this.items.filter(({ title }) => normalizeCatalogTitle(title.english ?? '').includes(term)) : this.items;
  });

  constructor(loadPage: LoadPopular) {
    this.loadPage = loadPage;
  }

  readonly chooseSeries = (series: boolean): void => {
    this.series = series;
    if (!this.genres.includes(this.genre)) this.genre = '';
    void this.reload();
  };

  readonly chooseGenre = (genre: string): void => {
    this.genre = genre;
    void this.reload();
  };

  readonly reload = (): Promise<void> => {
    this.items = [];
    this.skip = 0;
    this.query = '';
    return this.load();
  };

  readonly load = async (): Promise<void> => {
    const request = this.requests.next();
    this.loading = true;
    this.error = '';
    try {
      const { series, genre, skip } = this;
      const page = await this.loadPage({ series, ...(genre ? { genre } : {}) }, skip);
      if (this.requests.isCurrent(request)) this.append(page);
    } catch (reason) {
      if (this.requests.isCurrent(request)) this.error = errorMessage(reason);
    } finally {
      if (this.requests.isCurrent(request)) this.loading = false;
    }
  };

  private append(page: CatalogMedia[]): void {
    const known = new Set(this.items.map((item) => item.page));
    this.items = [...this.items, ...page.filter((item) => !known.has(item.page))];
    this.skip += POPULAR_PAGE;
    this.more = page.length > 0 && this.skip <= MAX_SKIP;
  }

  readonly dispose = (): void => {
    this.requests.next();
  };
}
