<script lang="ts">
  import {
    ArrowLeft,
    BookMarked,
    BookmarkPlus,
    CheckCircle2,
    CircleHelp,
    Clock3,
    ExternalLink,
    Film,
    Heart,
    Milestone,
    Meh,
    Play,
    Search,
    Star,
    ThumbsDown,
    Tv2,
    X
  } from '@lucide/svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput
  } from '$lib/components/ui/input-group';
  import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger
  } from '$lib/components/ui/select';
  import { Separator } from '$lib/components/ui/separator';
  import { Spinner } from '$lib/components/ui/spinner';
  import { Switch } from '$lib/components/ui/switch';
  import WatchingBadge from '$lib/components/social/WatchingBadge.svelte';
  import RevealImage from '$lib/components/shared/RevealImage.svelte';
  import ContextToolbar from '$lib/components/shared/ContextToolbar.svelte';
  import SectionHeader from '$lib/components/shared/SectionHeader.svelte';
  import AiringBar, { airingNow, timeUntilAiring } from '$lib/components/catalog/AiringBar.svelte';
  import AnimePosterCard from '$lib/components/catalog/AnimePosterCard.svelte';
  import SeriesTimeline from '$lib/components/catalog/SeriesTimeline.svelte';
  import PersonalScoreButton from '$lib/components/ratings/PersonalScoreButton.svelte';
  import CatalogLoading from '$lib/components/catalog/CatalogLoading.svelte';
  import CatalogNotice from '$lib/components/catalog/CatalogNotice.svelte';
  import { isDesktop, openTrailerPage } from '$lib/backend';
  import { decodeEntities, errorMessage, metadataLabel, posterSources, posterUrl } from '$lib/catalog';
  import type { MarkSeriesWatched } from '$lib/catalog/contracts';
  import { seriesDate, seriesListing, seriesStart, type LoadSeriesLinks } from '$lib/catalog/series';
  import { createSeriesNavigation } from '$lib/catalog/series.svelte';
  import { airingBadge, airingDateTimestamp, nextAiringTime } from '$lib/catalog/airing';
  import { playbackSource, preferredDownload, trailerLinks } from '$lib/catalog/media';
  import { TORRENT_PROVIDERS } from '$lib/settings';
  import { buildEpisodeSupplements, episodeNumberKey } from '$lib/episodeMetadata';
  import { canMarkSeriesWatched, firstUnwatchedEpisode, isSeriesComplete, librarySection, resumePosition } from '$lib/library';
  import { getRatings } from '$lib/ratings/store.svelte';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import {
    youtubeTrailerSearchPageUrl,
    youtubeTrailerSearchPlaybackUrl
  } from '$lib/trailers';
  import type {
    AniListDate,
    AniListRelationNode,
    DayName,
    DiscoveryVerdict,
    EpisodePlaybackRequest,
    LibraryEntry,
    PlaybackQuality,
    SubsPleaseDownload,
    SubsPleaseRelease,
    SubsPleaseScheduleShow,
    SubsPleaseShowResponse,
    TrailerPlaybackRequest
  } from '$lib/types';
  import { localTimezone } from '$lib/time';

  const TEXT_REVEAL_DURATION_MS = 360;

  let {
    show,
    fallbackImageUrl,
    day,
    libraryEntry,
    libraryEntries,
    loadSeriesLinks,
    discoveryVerdict,
    loadShow,
    onBack,
    onPlay,
    onPlayTrailer,
    onToggleLibrary,
    onSetDiscoveryVerdict,
    onToggleWatched,
    onMarkSeriesWatched,
    onShowLoaded,
    onOpenRelation,
    preferredQuality
  }: {
    show: SubsPleaseScheduleShow;
    fallbackImageUrl?: string;
    day?: DayName;
    libraryEntry?: LibraryEntry;
    libraryEntries: LibraryEntry[];
    loadSeriesLinks: LoadSeriesLinks;
    discoveryVerdict?: DiscoveryVerdict;
    loadShow: (
      slug: string,
      timezone: string,
      anilistId?: number
    ) => Promise<SubsPleaseShowResponse>;
    onBack: () => void | Promise<void>;
    onPlay: (request: EpisodePlaybackRequest) => Promise<void>;
    onPlayTrailer: (request: TrailerPlaybackRequest) => void | Promise<void>;
    onToggleLibrary: (
      details: SubsPleaseShowResponse,
      show: SubsPleaseScheduleShow,
      day?: DayName
    ) => void;
    onSetDiscoveryVerdict: (
      details: SubsPleaseShowResponse,
      show: SubsPleaseScheduleShow,
      day: DayName | undefined,
      verdict?: DiscoveryVerdict
    ) => void;
    onToggleWatched: (slug: string, episode: string) => void;
    onMarkSeriesWatched: MarkSeriesWatched;
    onShowLoaded: (
      details: SubsPleaseShowResponse,
      show: SubsPleaseScheduleShow,
      day?: DayName
    ) => void;
    onOpenRelation: (media: AniListRelationNode) => Promise<void>;
    preferredQuality: PlaybackQuality;
  } = $props();

  const timezone = localTimezone();
  const ratings = getRatings();
  const navigation = createSeriesNavigation((ids) => loadSeriesLinks(ids));
  let page: HTMLElement;
  const calendarDayFormatter = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: timezone
  });
  const todayCalendarDay = calendarDayFormatter.format(new Date());
  let details = $state<SubsPleaseShowResponse | null>(null);
  let loadedShowPage = $state('');
  let mediaRevealShowPage = $state('');
  let detailsLoading = $state(true);
  let detailsError = $state('');
  let detailsRetry = $state(0);
  let episodeQuery = $state('');
  let episodeLimit = $state(18);
  let playingKey = $state('');
  let trailerError = $state('');
  let watchError = $state('');
  let detailsReady = $derived(
    !detailsLoading && loadedShowPage === show.page && details !== null
  );
  let mediaRevealReady = $derived(
    detailsReady && mediaRevealShowPage === show.page
  );
  let episodeSupplements = $derived(buildEpisodeSupplements(details));
  const airingAt = $derived.by(() => {
    if (!details || (libraryEntry && isSeriesComplete(libraryEntry))) return;
    if (details.episode_count && Object.keys(details.episode).length >= details.episode_count) return;
    return nextAiringTime({
      status: details.status ?? libraryEntry?.status,
      airingAt: details.next_airing_episode?.airingAt ?? (details.status ? undefined : libraryEntry?.nextAiringAt),
      day,
      time: show.time
    });
  });
  const upcoming = $derived(timeUntilAiring(airingAt) > 0);
  const sources = $derived([...new Set(Object.values(details?.episode ?? {})
    .map((release) => TORRENT_PROVIDERS[release.provider ?? 'subsplease'].label))]);
  let prominentTags = $derived.by(() =>
    [...(details?.tags ?? [])]
      .filter((tag) => !tag.isGeneralSpoiler && !tag.isMediaSpoiler)
      .sort((left, right) => (right.rank ?? 0) - (left.rank ?? 0))
      .slice(0, 6)
  );
  let primaryStudios = $derived.by(() =>
    (details?.studios?.nodes ?? [])
      .filter((studio) => studio.isAnimationStudio !== false)
      .map((studio) => studio.name)
      .slice(0, 2)
  );

  let episodes = $derived.by(() => {
    const all = Object.values(details?.episode ?? {});
    const term = episodeQuery.trim().toLowerCase();
    return (term
      ? all.filter((release) => {
          const supplement = episodeSupplements.get(episodeNumberKey(release.episode));
          return `${release.show} ${release.episode} ${supplement?.title ?? ''}`
            .toLowerCase()
            .includes(term);
        })
      : all
    ).sort((left, right) => {
      const leftEpisode = Number.parseFloat(left.episode);
      const rightEpisode = Number.parseFloat(right.episode);
      if (Number.isFinite(leftEpisode) && Number.isFinite(rightEpisode)) return rightEpisode - leftEpisode;
      return new Date(right.release_date).getTime() - new Date(left.release_date).getTime();
    });
  });
  let nextEpisodeRelease = $derived.by(() => {
    const releases = Object.values(details?.episode ?? {});
    const episode = firstUnwatchedEpisode(
      releases.map((release) => release.episode),
      libraryEntry?.watchedEpisodes
    );
    return releases.find((release) => release.episode === episode);
  });
  let nextEpisodeDownload = $derived(
    nextEpisodeRelease ? preferredDownload(nextEpisodeRelease, preferredQuality) : undefined
  );
  let nextEpisodeKey = $derived(
    nextEpisodeRelease ? `${nextEpisodeRelease.show}-${nextEpisodeRelease.episode}` : ''
  );
  let nextEpisodeResumeAt = $derived(
    nextEpisodeRelease ? resumePosition(libraryEntry, nextEpisodeRelease.episode) : 0
  );
  let continuingSeries = $derived(
    Boolean(
      nextEpisodeRelease &&
        libraryEntry?.watchedEpisodes.some((episode) =>
          Object.values(details?.episode ?? {}).some((release) => release.episode === episode)
        )
    )
  );
  let exactTrailerUrl = $derived(trailerLinks(details?.trailer).watchUrl);
  let trailerTargetUrl = $derived(
    exactTrailerUrl || youtubeTrailerSearchPageUrl(details?.title || show.title)
  );
  const selectedId = $derived((detailsReady && details ? details.metadata_id : undefined) ?? show.anilist_id);
  let timelineOpen = $state(false);
  const timeline = $derived.by(() => {
    if (!detailsReady || !details) return;
    if (!details.relations?.edges) return navigation.parts.find((part) => part.id === selectedId);
    return seriesStart(details, show)?.current;
  });
  const premiere = $derived(timeline?.status === 'NOT_YET_RELEASED' ? seriesDate(timeline) : undefined);
  const canMarkCurrent = $derived.by(() => {
    if (!detailsReady || !details || !selectedId) return false;
    if (libraryEntry && librarySection(libraryEntry) === 'completed') return false;
    const rating = ratings.index.find({ anilistId: selectedId, malId: details.mal_id, slug: details.slug });
    if (!libraryEntry && rating?.listStatus === 'Completed') return false;
    return canMarkSeriesWatched(details.status ?? libraryEntry?.status,
      details.episode_count ?? libraryEntry?.episodeCount, Object.keys(details.episode).length);
  });

  function openTimeline() {
    if (!details || !timeline) return;
    watchError = '';
    void navigation.select(details, show);
    timelineOpen = true;
  }

  function markWatched(part?: AniListRelationNode) {
    watchError = '';
    try {
      if (part && part.id !== selectedId) {
        const other = seriesListing(part, libraryEntries.find((entry) => entry.anilistId === part.id));
        onMarkSeriesWatched(other.details, other.show);
      } else if (canMarkCurrent && details) {
        onMarkSeriesWatched(details, show, day);
      }
    } catch (reason) {
      watchError = errorMessage(reason);
    }
  }

  $effect(() => {
    const activeShow = show;
    const activeDay = day;
    detailsRetry;
    let cancelled = false;
    timelineOpen = false;
    page.scrollTop = 0;
    details = null;
    loadedShowPage = '';
    detailsLoading = true;
    detailsError = '';
    episodeQuery = '';
    episodeLimit = 18;
    trailerError = '';
    watchError = '';
    loadShow(activeShow.page, timezone, activeShow.anilist_id)
      .then((nextDetails) => {
        if (cancelled) return;
        details = nextDetails;
        loadedShowPage = activeShow.page;
        if (Object.keys(nextDetails.episode).length) onShowLoaded(nextDetails, activeShow, activeDay);
      })
      .catch((reason) => {
        if (!cancelled) detailsError = errorMessage(reason);
      })
      .finally(() => {
        if (!cancelled) detailsLoading = false;
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const activePage = show.page;
    if (!detailsReady) {
      mediaRevealShowPage = '';
      return;
    }

    const timer = window.setTimeout(() => {
      if (show.page === activePage && loadedShowPage === activePage) {
        mediaRevealShowPage = activePage;
      }
    }, TEXT_REVEAL_DURATION_MS);

    return () => window.clearTimeout(timer);
  });

  function releaseDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(date);
  }

  function airingDate(value: number): string {
    const date = new Date(value * 1000);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: timezone
    }).format(date);
  }

  function animeDate(value?: AniListDate): string {
    if (!value?.year) return '';
    if (!value.month) return String(value.year);
    const date = new Date(Date.UTC(value.year, value.month - 1, value.day ?? 1));
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      ...(value.day ? { day: 'numeric' as const } : {}),
      year: 'numeric',
      timeZone: 'UTC'
    }).format(date);
  }

  function originalRun(): string {
    const start = animeDate(details?.start_date);
    const end = animeDate(details?.end_date);
    if (!start) return end;
    return `${start} – ${end || (details?.status === 'RELEASING' ? 'present' : 'TBA')}`;
  }

  function seasonLabel(): string {
    if (!details?.season) return details?.year ? String(details.year) : '';
    return `${metadataLabel(details.season)}${details.year ? ` ${details.year}` : ''}`;
  }

  function countryLabel(value: string): string {
    try {
      return new Intl.DisplayNames(['en'], { type: 'region' }).of(value) ?? value;
    } catch {
      return value;
    }
  }

  function popularityLabel(value: number): string {
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
      value
    );
  }

  function qualityLabel(release: SubsPleaseRelease): string {
    return [...new Set(release.downloads.map((download) => download.res))]
      .sort((left, right) => Number(left) - Number(right))
      .map((quality) => quality ? `${quality}p` : 'Auto')
      .join(' · ');
  }

  function nextAiringLabel(): string {
    const airing = details?.next_airing_episode;
    if (!upcoming || !airing || airing.airingAt * 1000 !== airingAt) return '';
    return `Episode ${airing.episode} airs ${airingDate(airing.airingAt)}`;
  }

  function wasReleasedToday(value: string): boolean {
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && calendarDayFormatter.format(date) === todayCalendarDay;
  }

  function isWatched(episode: string): boolean {
    return libraryEntry?.watchedEpisodes.includes(episode) ?? false;
  }

  function setDiscoveryVerdict(value: unknown) {
    if (!details) return;
    const verdict = String(value);
    onSetDiscoveryVerdict(
      details,
      show,
      day,
      verdict === 'love' || verdict === 'maybe' || verdict === 'pass' ? verdict : undefined
    );
  }

  async function openTrailer() {
    if (!details) return;
    trailerError = '';
    try {
      if (isDesktop()) {
        await onPlayTrailer({
          url: youtubeTrailerSearchPlaybackUrl(details.title || show.title),
          title: `${decodeEntities(details.title || show.title)} · Trailer`,
          thumbnail:
            details.trailer?.thumbnail ||
            details.banner_image_url ||
            posterUrl(details.image_url) ||
            undefined
        });
      } else {
        await openTrailerPage(trailerTargetUrl);
      }
    } catch (reason) {
      trailerError = errorMessage(reason);
    }
  }

  async function playRelease(
    key: string,
    release: SubsPleaseRelease,
    download?: SubsPleaseDownload
  ) {
    if (!download) return;
    playingKey = key;
    try {
      await onPlay({
        anilistId: details?.metadata_id ?? show.anilist_id,
        slug: details?.slug || show.page,
        title: details?.title || show.title,
        imageUrl: details?.image_url || show.image_url,
        episode: release.episode,
        ...playbackSource(release, download),
        day,
        airingTime: show.time
      });
    } finally {
      playingKey = '';
    }
  }
</script>

<section
  bind:this={page}
  class="section-page h-full min-h-0 overflow-y-auto bg-(--bg) text-(--text)"
  data-content-state={detailsReady ? mediaRevealReady ? 'media-enabled' : 'text-ready' : detailsError ? 'error' : 'loading'}
  aria-label={`${show.title} details`}
>
  {#if timelineOpen && timeline}
    <SeriesTimeline {navigation} currentId={timeline.id} currentSlug={details?.slug || show.page} entries={libraryEntries}
      currentEntry={libraryEntry} onOpen={onOpenRelation} {canMarkCurrent} onMarkWatched={markWatched}
      {watchError} onClose={() => timelineOpen = false} />
  {/if}
  <ContextToolbar overlay class="justify-start">
    <Button data-mobile-back variant="ghost" size="sm" class="gap-2 bg-(--bg-elevated)/60" onclick={() => void onBack()}>
      <ArrowLeft class="size-4" /> Back
    </Button>
    <Separator orientation="vertical" class="h-6" />
    <p class="min-w-0 truncate text-sm font-medium text-(--text)/60">
      {decodeEntities(detailsReady && details ? details.title : show.title)}
    </p>
  </ContextToolbar>

  {#if detailsLoading || (!detailsReady && !detailsError)}
    <CatalogLoading class="text-reveal min-h-full px-5 pt-16 motion-safe:[animation-delay:200ms]" label="Loading show details" />
  {:else if detailsError}
    <div class="grid min-h-full place-items-center bg-(--bg) px-5 pt-16 pb-5">
      <Alert variant="destructive" class="max-w-xl">
        <Tv2 class="size-5" />
        <AlertTitle>Show unavailable</AlertTitle>
        <AlertDescription>{detailsError}</AlertDescription>
        <Button variant="ghost" size="sm" class="mt-4" onclick={() => (detailsRetry += 1)}>Try again</Button>
      </Alert>
    </div>
  {:else if detailsReady && details}
  {@const poster = posterSources(details.image_url, show.image_url, fallbackImageUrl, libraryEntry?.imageUrl)}
  {@const series = { title: details.title, slug: details.slug || show.page, anilistId: details.metadata_id ?? show.anilist_id, imageUrl: poster.imageUrl }}
  <section class="media-placeholder relative isolate min-h-[42rem] overflow-hidden lg:min-h-[52rem]" aria-label="Show introduction">
    {#if details.banner_image_url || details.image_url}
      <RevealImage
        class="absolute inset-0 -z-30 size-full scale-105 object-cover object-[center_28%] opacity-70 blur-[2px]"
        src={posterUrl(details.banner_image_url || details.image_url)}
        alt=""
        loading="eager"
        fetchpriority="high"
        reveal={mediaRevealReady}
      />
    {/if}
    <div class="absolute inset-0 -z-20 bg-gradient-to-r from-(--bg)/85 via-(--bg)/38 to-(--bg)/15"></div>
    <div
      class="absolute inset-0 -z-10"
      style="background: linear-gradient(to bottom, rgba(0, 0, 0, 0.14) 0%, transparent 38%, color-mix(in srgb, var(--bg) 22%, transparent) 62%, color-mix(in srgb, var(--bg) 72%, transparent) 80%, var(--bg) 96%);"
    ></div>

    <div class="mx-auto flex min-h-[42rem] max-w-7xl items-end px-4 pb-40 pt-16 sm:px-6 sm:pt-24 md:pt-36 lg:min-h-[52rem] lg:px-12 lg:pb-64">
      <div class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-4 sm:gap-7 md:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div class="mx-auto w-40 rounded-xl shadow-2xl shadow-black/35 md:w-full">
          <AnimePosterCard
            {...series}
            fallbackImageUrl={poster.fallbackImageUrl}
            verdict={discoveryVerdict}
            subsplease={Boolean(details.subsplease_id || sources.includes(TORRENT_PROVIDERS.subsplease.label))}
            airing={airingBadge(details.status ?? libraryEntry?.status, airingDateTimestamp(details.end_date) ?? libraryEntry?.finishedAt, airingNow())}
            reveal={mediaRevealReady}
            detail
          />
        </div>
        <div class="min-w-0 pb-2 drop-shadow-sm max-sm:[&_button]:max-w-full max-sm:[&_button]:whitespace-normal">
          <h1 class:text-reveal={Boolean(details)} class="max-w-4xl text-4xl font-semibold leading-[0.98] tracking-[-0.06em] wrap-anywhere sm:text-5xl lg:text-7xl">
            {decodeEntities(details.title)}
          </h1>
          <div class:text-reveal={Boolean(details)} class="mt-5 flex flex-wrap gap-2" aria-label="Show tags and details">
            <WatchingBadge {series} />
            {#each details?.genres?.slice(0, 4) ?? [] as genre (genre)}
              <Badge class="bg-blue-500/22 text-blue-100 backdrop-blur">{genre}</Badge>
            {/each}
            {#if libraryEntry}
              <Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur"><BookMarked class="size-3" /> In your library</Badge>
            {/if}
            {#each sources as source}
              <Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur"><Tv2 class="size-3" /> {source}</Badge>
            {/each}
            {#if details?.year}<Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur">{details.year}</Badge>{/if}
            {#if details?.format}<Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur">{metadataLabel(details.format)}</Badge>{/if}
            {#if details?.status}<Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur">{metadataLabel(details.status)}</Badge>{/if}
            {#if details?.episode_count}<Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur">{details.episode_count} episodes</Badge>{/if}
            {#if details?.duration}<Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur"><Clock3 class="size-3" /> {details.duration} min</Badge>{/if}
            {#if details?.average_score}<Badge class="bg-(--bg-elevated)/75 text-(--text)/70 backdrop-blur"><Star class="size-3" fill="currentColor" /> {details.average_score}%</Badge>{/if}
          </div>
          <div class="mt-5 flex flex-wrap gap-2 sm:mt-7 max-sm:[&_button]:flex-auto max-sm:[&_button]:px-3 max-sm:[&_button]:text-sm">
            {#if nextEpisodeRelease && nextEpisodeDownload}
              <Button
                size="lg"
                class="gap-2"
                disabled={Boolean(playingKey)}
                aria-label={nextEpisodeResumeAt
                  ? `Resume episode ${nextEpisodeRelease.episode} of ${decodeEntities(details?.title || show.title)} at ${formatPlaybackTime(nextEpisodeResumeAt)}`
                  : `${continuingSeries ? 'Continue with' : 'Play'} episode ${nextEpisodeRelease.episode} of ${decodeEntities(details?.title || show.title)}`}
                onclick={() => nextEpisodeRelease && void playRelease(nextEpisodeKey, nextEpisodeRelease, nextEpisodeDownload)}
              >
                {#if playingKey === nextEpisodeKey}<Spinner class="size-4 border-(--bg)/20 border-t-(--bg)" />{:else}<Play class="size-4" fill="currentColor" />{/if}
                {#if nextEpisodeResumeAt}
                  Resume episode {nextEpisodeRelease.episode} · {formatPlaybackTime(nextEpisodeResumeAt)}
                {:else}
                  {continuingSeries ? 'Continue' : 'Play'} episode {nextEpisodeRelease.episode}
                {/if}
              </Button>
            {/if}
            <Button
              variant={nextEpisodeRelease && nextEpisodeDownload ? 'ghost' : 'default'}
              size="lg"
              class="gap-2 {nextEpisodeRelease && nextEpisodeDownload ? 'bg-(--bg-elevated)/72 backdrop-blur' : ''}"
              disabled={detailsLoading}
              onclick={() => void openTrailer()}
            >
              {#if detailsLoading}<Spinner class="size-4 border-(--bg)/20 border-t-(--bg)" />{:else}<Film class="size-4" />{/if}
              Watch trailer <ExternalLink class="size-3.5 opacity-55" />
            </Button>
          </div>
          <div class="mt-2 flex flex-wrap gap-2 max-sm:[&_button]:flex-auto max-sm:[&_button]:px-3 max-sm:[&_button]:text-sm">
            <PersonalScoreButton
              series={{ ...series, malId: details.mal_id ?? undefined, episodes: details.episode_count }}
              entry={libraryEntry}
              detail
            />
            {#if timeline}
              <Button variant="ghost" size="lg" class="gap-2 bg-(--bg-elevated)/72 backdrop-blur focus-visible:outline-2 focus-visible:outline-chart-1"
                aria-haspopup="dialog" onclick={openTimeline}>
                <Milestone class="size-4" /> Timeline
              </Button>
            {/if}
            {#if airingAt}<AiringBar {airingAt} />{/if}
            {#if canMarkCurrent}
              <Button variant="ghost" size="lg" class="gap-2 bg-(--bg-elevated)/72 backdrop-blur focus-visible:outline-2 focus-visible:outline-chart-1"
                onclick={() => markWatched()}>
                <CheckCircle2 class="size-4" /> Mark as watched
              </Button>
            {/if}
            {#if sources.length || libraryEntry || details.subsplease_id || details.metadata_id}
            <Select
              type="single"
              value={discoveryVerdict ?? 'unknown'}
              onValueChange={setDiscoveryVerdict}
            >
              <SelectTrigger
                class="h-11 min-w-28 rounded-3xl bg-(--bg-elevated)/72 backdrop-blur sm:min-w-36"
                disabled={!details}
                aria-label="Taste status"
                title={`Taste: ${discoveryVerdict === 'love' ? 'Love' : discoveryVerdict === 'maybe' ? 'OK' : discoveryVerdict === 'pass' ? 'Not for me' : 'Unknown'}`}
              >
                {#if discoveryVerdict === 'love'}
                  <Heart class="size-4 text-chart-5" fill="currentColor" /> <span>Love</span>
                {:else if discoveryVerdict === 'maybe'}
                  <Meh class="size-4 text-chart-3" /> <span>OK</span>
                {:else if discoveryVerdict === 'pass'}
                  <ThumbsDown class="size-4 text-(--text)/60" /> <span>Not for me</span>
                {:else}
                  <CircleHelp class="size-4 text-(--text)/45" /> <span>Unknown</span>
                {/if}
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unknown"><span class="flex items-center gap-2"><CircleHelp class="size-4 text-(--text)/45" /> Unknown</span></SelectItem>
                <SelectItem value="love"><span class="flex items-center gap-2"><Heart class="size-4 text-chart-5" fill="currentColor" /> Love</span></SelectItem>
                <SelectItem value="maybe"><span class="flex items-center gap-2"><Meh class="size-4 text-chart-3" /> OK</span></SelectItem>
                <SelectItem value="pass"><span class="flex items-center gap-2"><ThumbsDown class="size-4 text-(--text)/60" /> Not for me</span></SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="lg"
              class="gap-2 bg-(--bg-elevated)/72 backdrop-blur"
              disabled={!details}
              onclick={() => details && onToggleLibrary(details, show, day)}
            >
              {#if libraryEntry}<BookMarked class="size-4" /> Remove from library{:else}<BookmarkPlus class="size-4" /> Add to library{/if}
            </Button>
            {/if}
          </div>
          {#if trailerError}<p class="text-reveal mt-3 text-sm text-red-500">{trailerError}</p>{/if}
          {#if !timelineOpen && watchError}<p class="mt-3 text-sm text-red-400" role="alert">{watchError}</p>{/if}
        </div>
      </div>
    </div>
  </section>

  <article class="relative z-10 mx-auto -mt-36 max-w-7xl px-5 pb-24 lg:-mt-48 lg:px-12">
    <section class="grid gap-x-10 gap-y-6 pt-8 md:grid-cols-[minmax(0,1.8fr)_minmax(13rem,0.7fr)] lg:gap-x-16 lg:pt-10" aria-labelledby="story-title">
      <SectionHeader id="story-title" title="What is this show about?" class="col-span-full" />
      <div class="text-reveal">
        {#if details.synopsis}
          <p class="text-reveal max-w-3xl text-base leading-8 text-(--text)/62 lg:text-lg lg:leading-9">{decodeEntities(details.synopsis)}</p>
        {:else}
          <p class="text-base leading-8 text-(--text)/45">No description has been found for this show yet.</p>
        {/if}
        {#if prominentTags.length}
          <div class="mt-8" aria-label="Show themes">
            <p class="mb-3 text-[10px] font-medium uppercase tracking-[0.18em] text-(--text)/32">Themes</p>
            <div class="flex flex-wrap gap-2">
              {#each prominentTags as tag (tag.id)}
                <Badge class="bg-(--text)/6 text-(--text)/52">{tag.name}{#if tag.rank}<span class="text-(--text)/28">{tag.rank}%</span>{/if}</Badge>
              {/each}
            </div>
          </div>
        {/if}
      </div>
      <dl class="text-reveal grid content-start grid-cols-2 gap-x-5 gap-y-6 border-t border-(--text)/8 pt-7 text-sm md:grid-cols-1 md:border-l md:border-t-0 md:pl-8 md:pt-1">
        <div><dt class="text-(--text)/35">Available</dt><dd class="mt-1 font-medium">{Object.keys(details?.episode ?? {}).length}{details?.episode_count ? ` of ${details.episode_count}` : ''} episodes</dd></div>
        {#if libraryEntry}<div><dt class="text-(--text)/35">Watched</dt><dd class="mt-1 font-medium">{libraryEntry.watchedEpisodes.length} {libraryEntry.watchedEpisodes.length === 1 ? 'episode' : 'episodes'}</dd></div>{/if}
        {#if seasonLabel()}<div><dt class="text-(--text)/35">Season</dt><dd class="mt-1 font-medium">{seasonLabel()}</dd></div>{/if}
        {#if originalRun()}<div><dt class="text-(--text)/35">Original run</dt><dd class="mt-1 font-medium">{originalRun()}</dd></div>{/if}
        {#if details?.duration}<div><dt class="text-(--text)/35">Episode length</dt><dd class="mt-1 font-medium">About {details.duration} minutes</dd></div>{/if}
        {#if primaryStudios.length}<div><dt class="text-(--text)/35">Studio</dt><dd class="mt-1 font-medium">{primaryStudios.join(', ')}</dd></div>{/if}
        {#if details?.source}<div><dt class="text-(--text)/35">Source</dt><dd class="mt-1 font-medium">{metadataLabel(details.source)}</dd></div>{/if}
        {#if details?.country_of_origin}<div><dt class="text-(--text)/35">Origin</dt><dd class="mt-1 font-medium">{countryLabel(details.country_of_origin)}</dd></div>{/if}
        {#if details?.popularity}<div><dt class="text-(--text)/35">Popularity</dt><dd class="mt-1 font-medium">{popularityLabel(details.popularity)} AniList users</dd></div>{/if}
        {#if details?.metadata_source}<div><dt class="text-(--text)/35">Show data</dt><dd class="mt-1 font-medium">{details.metadata_source}</dd></div>{/if}
      </dl>
    </section>

    {#if details.providerWarnings?.length}
      <CatalogNotice kind="warning" title="Some releases could not be checked"
        description={details.providerWarnings.join(' ')} class="mt-8"
        actionLabel="Retry" onAction={() => (detailsRetry += 1)} />
    {/if}
    <section class="mt-10" aria-labelledby="episodes-title">
      <SectionHeader id="episodes-title" title="Episodes" />
      {#if !sources.length && premiere}
        <CatalogNotice centered title={premiere === 'TBA' ? 'Premiere date to be announced' : `Premieres ${premiere}`}
          description="This title has not aired yet." />
      {:else if !sources.length}
        <CatalogNotice
          centered
          title="No playable episodes found"
          description={nextAiringLabel() || 'Check your torrent providers in settings or try again later.'}
        />
      {:else}
        <div class="mt-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <p class="text-sm text-(--text)/60">
            {Object.keys(details.episode ?? {}).length} available{details.episode_count ? ` of ${details.episode_count}` : ''}{nextAiringLabel() ? ` · ${nextAiringLabel()}` : ''}
          </p>
          <InputGroup class="w-full md:w-64">
            <InputGroupAddon><Search class="size-4" /></InputGroupAddon>
            <InputGroupInput bind:value={episodeQuery} oninput={() => (episodeLimit = 18)} placeholder="Search episodes…" aria-label="Search episodes" />
            {#if episodeQuery}
              <InputGroupAddon align="inline-end"><Button variant="ghost" size="icon" class="size-7" aria-label="Clear search" onclick={() => (episodeQuery = '')}><X class="size-3.5" /></Button></InputGroupAddon>
            {/if}
          </InputGroup>
        </div>
        <div class="mt-8 overflow-hidden rounded-3xl bg-(--bg-elevated)">
          <table class="w-full border-collapse text-left">
            <thead class="bg-(--text)/[0.035] text-[10px] font-semibold uppercase tracking-[0.14em] text-(--text)/36">
              <tr>
                <th class="px-5 py-3.5">Episode</th>
                <th class="hidden px-5 py-3.5 sm:table-cell">Release</th>
                <th class="px-5 py-3.5">Watched</th>
                <th class="px-5 py-3.5 text-right"><span class="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody>
              {#each episodes.slice(0, episodeLimit) as release (`${release.show}-${release.episode}`)}
                {@const preferred = preferredDownload(release, preferredQuality)}
                {@const releaseKey = `${release.show}-${release.episode}`}
                {@const watched = isWatched(release.episode)}
                {@const resumeAt = resumePosition(libraryEntry, release.episode)}
                {@const releasedToday = wasReleasedToday(release.release_date)}
                {@const supplement = episodeSupplements.get(episodeNumberKey(release.episode))}
                {@const image = supplement?.thumbnail ?? ''}
                <tr class="border-t border-(--text)/7 transition-colors hover:bg-(--text)/[0.025]">
                  <td class="px-5 py-4">
                    <div class="flex min-w-0 items-center gap-4">
                      <div class="relative hidden aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-(--text)/6 sm:block lg:w-32">
                        <Film class="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-(--text)/18" />
                        {#if image}
                          <RevealImage class="absolute inset-0 size-full object-cover" src={image} alt="" loading="lazy" reveal={mediaRevealReady} />
                        {/if}
                      </div>
                      <div class="min-w-0">
                        <span class="flex flex-wrap items-center gap-2">
                          <strong class="block text-sm">Episode {release.episode}</strong>
                          {#if releasedToday}<CheckCircle2 class="size-4 text-chart-1" aria-label="Released today" />{/if}
                        </span>
                        {#if supplement?.title}
                          <p class="mt-1 max-w-lg truncate text-sm text-(--text)/58" title={supplement.title}>{supplement.title}</p>
                        {/if}
                        <small class="mt-1 block text-[11px] text-(--text)/50" title={preferred?.releaseTitle}>
                          {TORRENT_PROVIDERS[release.provider ?? 'subsplease'].label}{preferred?.batch ? ' · Season pack' : ''} · {qualityLabel(release)}
                          {#if preferred?.seeders !== undefined} · {preferred.seeders} {preferred.seeders === 1 ? 'seed' : 'seeds'}{/if}
                          {supplement?.site ? ` · ${supplement.site} episode data` : ''}
                        </small>
                        {#if resumeAt}
                          <small class="mt-1 block text-[11px] font-medium text-(--text)/58">Stopped at {formatPlaybackTime(resumeAt)}</small>
                        {/if}
                        <small class="mt-1 block text-(--text)/38 sm:hidden">{releaseDate(release.release_date)}</small>
                      </div>
                    </div>
                  </td>
                  <td class="hidden px-5 py-4 text-sm text-(--text)/48 sm:table-cell">{releaseDate(release.release_date)}</td>
                  <td class="px-5 py-4">
                    {#if libraryEntry}
                      <label class="inline-flex items-center gap-2.5 text-xs font-medium text-(--text)/55">
                        <Switch
                          checked={watched}
                          aria-label={watched ? `Mark episode ${release.episode} as unwatched` : `Mark episode ${release.episode} as watched`}
                          onCheckedChange={(checked) => checked !== watched && onToggleWatched(details?.slug || show.page, release.episode)}
                        />
                        <span class="hidden md:inline">{watched ? 'Watched' : 'Unwatched'}</span>
                      </label>
                    {:else}
                      <span class="text-xs text-(--text)/30">—</span>
                    {/if}
                  </td>
                  <td class="px-5 py-4 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      class="gap-2"
                      disabled={!preferred || playingKey === releaseKey}
                      aria-label={resumeAt
                        ? `Resume episode ${release.episode} at ${formatPlaybackTime(resumeAt)}`
                        : `Play episode ${release.episode}`}
                      onclick={() => void playRelease(releaseKey, release, preferred)}
                    >
                      {#if playingKey === releaseKey}<Spinner class="size-3.5" />{:else}<Play class="size-3.5" fill="currentColor" />{/if}
                      <span class="hidden sm:inline">{resumeAt ? 'Resume' : 'Play'}</span>
                    </Button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if episodes.length === 0}<p class="py-16 text-center text-sm text-(--text)/45">No episodes found.</p>{/if}
        {#if episodes.length > episodeLimit}
          <Button variant="ghost" class="mt-6 w-full" onclick={() => (episodeLimit += 24)}>Show more <Badge class="ml-2">{episodes.length - episodeLimit}</Badge></Button>
        {/if}
      {/if}
    </section>
  </article>
  {/if}
</section>
