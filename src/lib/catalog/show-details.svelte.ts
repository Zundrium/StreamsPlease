import { Generation } from '$lib/async/generation';
import type { ShowDetails } from '$lib/catalog/types';
import { errorMessage } from '$lib/shared/errors';

type Selection<T> = { key: string; item: T; details: ShowDetails };
type Loader<T> = {
  request: (item: T) => Promise<ShowDetails>;
  accept: (item: T, details: ShowDetails) => boolean;
  keepPrevious?: boolean;
};

export class ShowDetailsLoader<T> {
  private readonly options: Loader<T>;
  private readonly requests = new Generation();
  private failure = $state({ key: '', message: '' });
  presented = $state.raw<Selection<T> | null>(null);
  loading = $state(false);

  constructor(options: Loader<T>) {
    this.options = options;
  }

  errorFor(key: string) {
    return this.failure.key === key ? this.failure.message : '';
  }

  clear() {
    this.requests.next();
    this.loading = false;
    this.presented = null;
    this.failure = { key: '', message: '' };
  }

  async load(key: string, item: T) {
    const request = this.requests.next();
    this.failure = { key: '', message: '' };
    if (!this.options.keepPrevious) this.presented = null;
    if (this.presented?.key === key) {
      this.presented = { ...this.presented, item };
      this.loading = false;
      return;
    }
    this.loading = true;
    await this.fetch(key, item, request);
  }

  private async fetch(key: string, item: T, request: number) {
    try {
      const details = await this.options.request(item);
      if (this.requests.isCurrent(request) && this.options.accept(item, details)) {
        this.presented = { key, item, details };
      }
    } catch (reason) {
      if (this.requests.isCurrent(request)) this.failure = { key, message: errorMessage(reason) };
    } finally {
      if (this.requests.isCurrent(request)) this.loading = false;
    }
  }
}
