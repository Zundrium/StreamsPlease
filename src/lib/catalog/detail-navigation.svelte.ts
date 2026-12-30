import { Generation } from '$lib/async/generation';
import { CONFIRMED_MATCH_CONFIDENCE, matchArchiveShow, saveProviderMapping } from '$lib/catalog/matching';
import { posterUrl, preferredTitle } from '$lib/catalog/presentation';
import type {
  AniListRelationNode, ArchiveIndex, ArchiveShow, DayName, ScheduleShow
} from '$lib/catalog/types';
import { catalogPage } from '$lib/torrent/providers';

export type DetailTarget = { show: ScheduleShow; day?: DayName };

interface NavigationOptions {
  index: () => Promise<ArchiveIndex | null | undefined>;
  saved?: (anilistId: number) => DetailTarget | undefined;
  scheduled?: (slug: string) => DetailTarget | undefined;
}

function relatedShow(media: AniListRelationNode, provider?: ArchiveShow, schedule?: DetailTarget): DetailTarget {
  return {
    day: schedule?.day,
    show: {
      title: preferredTitle(media),
      page: provider?.page ?? catalogPage(media.id),
      image_url: posterUrl(media.coverImage?.extraLarge ?? media.coverImage?.large ?? ''),
      time: schedule?.show.time ?? '',
      anilist_id: media.id,
      provider: provider?.provider
    }
  };
}

export class DetailNavigation {
  private readonly options: NavigationOptions;
  private readonly requests = new Generation();
  private history: DetailTarget[] = [];
  current = $state.raw<DetailTarget | null>(null);
  readonly show = $derived(this.current?.show);

  constructor(options: NavigationOptions) {
    this.options = options;
  }

  open(show: ScheduleShow, day?: DayName) {
    this.clear();
    this.current = { show, day };
  }

  openById(page: string, id: number) {
    this.open({ page, title: 'Series', anilist_id: id, image_url: '', time: '' });
  }

  related = async (media: AniListRelationNode) => {
    const request = this.requests.next();
    const saved = this.options.saved?.(media.id);
    if (saved) return this.push(saved);
    const index = await this.options.index().catch(() => undefined);
    if (!this.requests.isCurrent(request)) return;
    const match = matchArchiveShow(media, index?.shows ?? []);
    const provider = match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE ? match.provider : undefined;
    if (provider) saveProviderMapping(media.id, provider);
    const schedule = provider ? this.options.scheduled?.(provider.page) : undefined;
    this.push(relatedShow(media, provider, schedule));
  };

  private push(next: DetailTarget) {
    if (this.current) this.history.push(this.current);
    this.current = next;
  }

  back = () => {
    this.requests.next();
    this.current = this.history.pop() ?? null;
  };

  clear = () => {
    this.requests.next();
    this.history = [];
    this.current = null;
  };
}
