import type { CatalogClient } from '$lib/catalog/client';
import { animeTitles, CONFIRMED_MATCH_CONFIDENCE, matchSubsPleaseShow } from '$lib/catalog/matching';
import { preferredTitle } from '$lib/catalog/presentation';
import { mergeRecommendationDetails } from '$lib/discovery/recommendations';
import { errorMessage } from '$lib/errors';
import { findNyaaEpisodes, type ReleaseSeries } from '$lib/torrent/nyaa';
import { subsPleaseReleases } from '$lib/torrent/subsplease';
import type {
  CatalogMedia, LibraryEntry, NyaaRelease, SubsPleaseRelease,
  SubsPleaseShowResponse, TorrentProviderId
} from '$lib/types';

type Sources = Pick<CatalogClient, 'loadSearch' | 'loadMedia' | 'loadIndex' | 'loadShow' | 'loadNyaa' | 'loadSchedule'>
  & Partial<Pick<CatalogClient, 'loadNyaaPack'>>;
type Episodes = SubsPleaseShowResponse['episode'];

export function catalogPage(id: number): string {
  return `anilist-${id}`;
}

export function catalogPageId(page: string): number | undefined {
  const match = /^anilist-([1-9]\d{0,9})$/.exec(page);
  if (!match) return undefined;
  const id = Number(match[1]);
  return id <= 2_147_483_647 ? id : undefined;
}

export function releaseSeries(media: CatalogMedia): ReleaseSeries {
  return {
    title: preferredTitle(media), aliases: animeTitles(media), episodes: media.episodes,
    format: media.format, year: media.seasonYear, status: media.status
  };
}

function episodeKey(value: string): string {
  return /^\d+(?:\.\d+)?$/.test(value) ? String(Number(value)) : value;
}

export function mergeEpisodes(
  order: readonly TorrentProviderId[],
  sources: Partial<Record<TorrentProviderId, SubsPleaseRelease[]>>,
  previous: readonly string[] = []
): Episodes {
  const labels = new Map(previous.map((episode) => [episodeKey(episode), episode]));
  const episodes = new Map<string, SubsPleaseRelease>();
  for (const provider of order) {
    for (const release of sources[provider] ?? []) {
      if (!release.episode.trim() || release.episode.length > 16 || /[\u0000-\u001f\u007f]/.test(release.episode)) continue;
      const key = episodeKey(release.episode);
      if (episodes.has(key)) continue;
      const downloads = release.downloads.filter(({ magnet }) =>
        magnet.length <= 32_768 && /^magnet:\?xt=urn:btih:(?:[\da-f]{40}|[a-z2-7]{32})(?:&|$)/i.test(magnet)
      );
      if (!downloads.length) continue;
      episodes.set(key, { ...release, provider, episode: labels.get(key) ?? release.episode, downloads });
    }
  }
  return Object.fromEntries(episodes);
}

function complete(episodes: Episodes, count?: number): boolean {
  if (!count || count > Object.keys(episodes).length) return false;
  for (let episode = 1; episode <= count; episode++) {
    if (!episodes[String(episode)]) return false;
  }
  return true;
}

function savedDetails(slug: string, entry?: LibraryEntry): SubsPleaseShowResponse {
  return {
    slug, title: entry?.title ?? '', image_url: entry?.imageUrl ?? '', synopsis: entry?.synopsis ?? '',
    banner_image_url: entry?.bannerImageUrl, genres: entry?.genres, year: entry?.year,
    average_score: entry?.averageScore, trailer: entry?.trailer, metadata_id: entry?.anilistId,
    mal_id: entry?.malId, episode_count: entry?.episodeCount, episode: {}, batch: {}
  };
}

export function createTorrentProviders(
  client: Sources,
  enabled: () => readonly TorrentProviderId[],
  library: () => readonly LibraryEntry[] = () => []
) {
  const recent = new Map<number, { media: CatalogMedia; query: string; source?: string }>();

  function rememberMedia(media: CatalogMedia, source?: string, query = preferredTitle(media)): void {
    recent.delete(media.id);
    recent.set(media.id, { media, query, source });
    if (recent.size > 100) {
      const oldest = recent.keys().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }
  }

  async function loadSearch(query: string) {
    const response = await client.loadSearch(query);
    for (const media of response.results) rememberMedia(media, response.provenance?.label, query);
    return response;
  }

  async function loadIndex() {
    return enabled().includes('subsplease') ? client.loadIndex() : { shows: [] };
  }

  async function loadSchedule(timezone: string) {
    return enabled().includes('subsplease') ? client.loadSchedule(timezone) : { tz: timezone, schedule: {} };
  }

  async function loadNyaa(query: string): Promise<NyaaRelease[]> {
    return enabled().includes('nyaa') ? client.loadNyaa(query) : [];
  }

  async function loadShow(
    slug: string, timezone: string, anilistId?: number, includeMetadata = true,
    listing?: { media: CatalogMedia; source?: string }
  ): Promise<SubsPleaseShowResponse> {
    const order = enabled();
    const pageId = catalogPageId(slug);
    if (pageId && anilistId && anilistId !== pageId) throw new Error('This series has a different AniList ID.');
    const id = anilistId ?? pageId;
    const entry = library().find((item) => id ? item.anilistId === id : item.slug === slug);
    const previous = entry ? [...entry.availableEpisodes, ...entry.watchedEpisodes] : [];
    if (entry?.resumePoint) previous.push(entry.resumePoint.episode);
    const warnings: string[] = [];
    const search = id ? recent.get(id) : undefined;
    const fallback = listing && listing.media.id === id ? listing : search;
    let media = fallback?.media;
    let source = fallback?.source;
    let mediaRequest: Promise<CatalogMedia> | undefined;
    let details: SubsPleaseShowResponse | undefined;
    const sources: Partial<Record<TorrentProviderId, SubsPleaseRelease[]>> = {};
    let episode: Episodes = {};

    async function catalogDetails(): Promise<SubsPleaseShowResponse> {
      if (details) return details;
      if (id && (includeMetadata || (!entry && !media))) {
        try {
          mediaRequest ??= client.loadMedia(id);
          media = await mediaRequest;
          source = 'AniList';
        } catch (reason) {
          if (!media && !entry) throw reason;
        }
      }
      const fallback = savedDetails(slug, entry);
      details = media ? mergeRecommendationDetails(fallback, media, source) : fallback;
      return details;
    }

    async function archiveReleases() {
      let archivePage = slug;
      if (pageId) {
        if (!media) await catalogDetails();
        const identity = media ?? { id: pageId, title: { userPreferred: entry?.title } };
        const match = matchSubsPleaseShow(identity, (await loadIndex()).shows);
        if (!match || match.confidence < CONFIRMED_MATCH_CONFIDENCE) return [];
        archivePage = match.provider.page;
      }
      const archive = await client.loadShow(archivePage, timezone, id, includeMetadata);
      if (id && archive.metadata_id && archive.metadata_id !== id) throw new Error('SubsPlease matched a different series.');
      details = includeMetadata && !archive.metadata_id && media
        ? mergeRecommendationDetails(archive, media, source)
        : archive;
      return subsPleaseReleases(archive);
    }

    async function indexedReleases() {
      const show = await catalogDetails();
      if (!show.title) return [];
      const inspect = client.loadNyaaPack;
      return findNyaaEpisodes(loadNyaa, {
        title: show.title, aliases: [...(media ? animeTitles(media) : []), show.archive_title ?? ''],
        episodes: show.episode_count ?? media?.episodes ?? entry?.episodeCount,
        format: show.format ?? media?.format, year: show.year ?? media?.seasonYear,
        status: show.status ?? media?.status
      }, [show.archive_title, media?.title.romaji, search?.query], (reason) => warnings.push(errorMessage(reason)),
        inspect && ((torrentId, hash) => enabled().includes('nyaa') ? inspect(torrentId, hash) : Promise.resolve([])));
    }

    const adapters: Record<TorrentProviderId, () => Promise<SubsPleaseRelease[]>> = {
      subsplease: archiveReleases,
      nyaa: indexedReleases
    };
    const providers = !id && !entry && order.includes('subsplease')
      ? (['subsplease', ...order.filter((provider) => provider !== 'subsplease')] as const) : order;
    for (const provider of providers) {
      if (!enabled().includes(provider)) continue;
      try {
        sources[provider] = await adapters[provider]();
        episode = mergeEpisodes(order, sources, previous);
        if (order[0] === provider && complete(episode, details?.episode_count ?? media?.episodes ?? entry?.episodeCount)) break;
      } catch (reason) {
        warnings.push(errorMessage(reason));
      }
    }
    const show = await catalogDetails();
    if (!show.title) throw new Error(warnings[0] ?? 'No series details are available.');
    return { ...show, episode, providerWarnings: warnings };
  }

  async function refreshLibraryShow(entry: LibraryEntry, timezone: string) {
    if (!enabled().includes('subsplease') || catalogPageId(entry.slug)) return;
    const show = await client.loadShow(entry.slug, timezone, entry.anilistId, false);
    const episode = mergeEpisodes(['subsplease'], { subsplease: subsPleaseReleases(show) },
      [...entry.availableEpisodes, ...entry.watchedEpisodes]);
    if (!Object.keys(episode).length || entry.availableEpisodes.some((number) => !episode[episodeKey(number)])) return;
    return { ...show, episode };
  }

  return { rememberMedia, loadSearch, loadIndex, loadSchedule, loadNyaa, loadShow, refreshLibraryShow };
}
