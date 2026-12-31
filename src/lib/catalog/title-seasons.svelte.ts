import { Generation } from '$lib/async/generation';
import { posterSources, preferredTitle } from '$lib/catalog/presentation';
import type { CatalogMedia, ScheduleShow } from '$lib/catalog/types';
import { errorMessage } from '$lib/shared/errors';

export function titleShow(media: CatalogMedia): ScheduleShow {
  const { imageUrl } = posterSources(media.coverImage?.extraLarge, media.coverImage?.large);
  return { title: preferredTitle(media), page: media.page ?? '', image_url: imageUrl, time: '' };
}

export class TitleSeasons {
  private readonly loadSeasons: (page: string) => Promise<CatalogMedia[]>;
  private readonly openShow: (show: ScheduleShow) => void;
  private readonly requests = new Generation();
  current = $state.raw<{ title: string; items: CatalogMedia[] }>();
  opening = $state('');
  error = $state('');

  constructor(loadSeasons: (page: string) => Promise<CatalogMedia[]>, openShow: (show: ScheduleShow) => void) {
    this.loadSeasons = loadSeasons;
    this.openShow = openShow;
  }

  readonly open = (media: CatalogMedia): void => {
    this.close();
    if (media.format === 'MOVIE') this.openShow(titleShow(media));
    else void this.openSeries(media);
  };

  private async openSeries(media: CatalogMedia): Promise<void> {
    const request = this.requests.current;
    this.opening = media.page ?? '';
    try {
      const items = await this.loadSeasons(this.opening);
      if (!this.requests.isCurrent(request)) return;
      if (items.length > 1) this.current = { title: preferredTitle(media), items };
      else this.openShow(titleShow(items[0]));
    } catch (reason) {
      if (this.requests.isCurrent(request)) this.error = errorMessage(reason);
    } finally {
      if (this.requests.isCurrent(request)) this.opening = '';
    }
  }

  readonly close = (): void => {
    this.requests.next();
    this.current = undefined;
    this.opening = '';
    this.error = '';
  };
}
