<script lang="ts">
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import AiringBar, { airingNow, timeUntilAiring } from '$lib/catalog/components/AiringBar.svelte';
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import SeriesTimeline from '$lib/pages/details/SeriesTimeline.svelte';
  import PersonalScoreButton from '$lib/ratings/components/PersonalScoreButton.svelte';
  import CatalogLoading from '$lib/catalog/components/CatalogLoading.svelte';
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import EpisodeList from '$lib/pages/details/EpisodeList.svelte';
  import ShowStory from '$lib/pages/details/ShowStory.svelte';
  import {
    ArrowLeft,
    BookMarked,
    BookmarkPlus,
    CheckCircle2,
    CircleHelp,
    Film,
    Heart,
    Link,
    Milestone,
    Meh,
    Play,
    ThumbsDown,
    Tv2,
    Users
  } from '@lucide/svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/ui/alert';
  import { Badge } from '$lib/ui/badge';
  import { Button } from '$lib/ui/button';
  import { Select, SelectContent, SelectItem, SelectTrigger } from '$lib/ui/select';
  import { detailAction } from '$lib/pages/details/detail-action';
  import { placementButtons } from '$lib/catalog/components/placement';
  import { getTogether } from '$lib/social/context';
  import { Separator } from '$lib/ui/separator';
  import { Spinner } from '$lib/ui/spinner';
  import { isDesktop, isTelevision, openTrailerPage } from '$lib/backend/invoke';
  import { decodeEntities, metadataLabel, posterSources, posterUrl, releaseLabels } from '$lib/catalog/presentation';
  import { errorMessage } from '$lib/shared/errors';
  import { seriesDate, seriesListing, seriesStart } from '$lib/catalog/series';
  import { createSeriesNavigation } from '$lib/catalog/series.svelte';
  import { airingBadge, airingDateTimestamp, nextAiringTime } from '$lib/catalog/airing';
  import { preferredDownload, trailerLinks } from '$lib/catalog/media';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import {
    canMarkSeriesWatched,
    firstUnwatchedEpisode,
    isSeriesComplete,
    librarySection
  } from '$lib/library/selectors';
  import { resumePosition } from '$lib/library/resume';
  import { getRatings } from '$lib/ratings/store.svelte';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { youtubeTrailerSearchPageUrl } from '$lib/player/trailers/links';
  import type {
    AniListRelationNode,
    DayName,
    ReleaseDownload,
    EpisodeRelease,
    ScheduleShow
  } from '$lib/catalog/types';
  import { localTimezone } from '$lib/shared/time';
  import { untrack, onDestroy } from 'svelte';
  import { trailerRequest } from '$lib/player/trailers/request';
  import { playbackRequest } from '$lib/player/episodes/playback-request';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';
  import { ShowDetailsLoader } from '$lib/catalog/show-details.svelte';
  import { mediaRevealReady as revealMedia } from '$lib/ui/media/reveal.svelte';
  import { matchLibraryShow } from '$lib/library/identity';

  const tastes = [
    { value: 'unknown', label: 'Unknown', icon: CircleHelp, color: '' },
    { value: 'love', label: 'Love', icon: Heart, color: 'text-chart-5' },
    { value: 'maybe', label: 'OK', icon: Meh, color: 'text-chart-3' },
    { value: 'pass', label: 'Not for me', icon: ThumbsDown, color: 'text-(--text)/60' }
  ];

  let {
    show,
    fallbackImageUrl,
    day,
    libraryEntries,
    loadSeriesLinks,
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
    preferredQuality,
    sourceSetup
  }: CatalogDetailsActions & {
    show: ScheduleShow;
    fallbackImageUrl?: string;
    day?: DayName;
    onBack: () => void | Promise<void>;
    onOpenRelation: (media: AniListRelationNode) => Promise<void>;
  } = $props();

  const timezone = localTimezone();
  const ratings = getRatings();
  const config = getProviderConfig();
  const together = getTogether();
  const navigation = createSeriesNavigation((ids) => loadSeriesLinks(ids));
  let page: HTMLElement;
  const loader = new ShowDetailsLoader<{ show: ScheduleShow; day?: DayName }>({
    request: ({ show }) => loadShow(show.page, timezone, show.anilist_id),
    accept({ show, day }, details) {
      if (Object.keys(details.episode).length) onShowLoaded(details, show, day);
      return true;
    }
  });
  const details = $derived(loader.presented?.details ?? null);
  const detailsError = $derived(loader.errorFor(show.page));
  let detailsRetry = $state(0);
  let playingKey = $state('');
  let trailerError = $state('');
  let watchError = $state('');
  const detailsReady = $derived(!loader.loading && loader.presented?.key === show.page);
  const match = $derived(detailsReady && details ? matchLibraryShow(libraryEntries, details, show) : undefined);
  const libraryEntry = $derived(match?.entry?.following ? match.entry : undefined);
  const discoveryVerdict = $derived(match?.entry?.discoveryVerdict);
  const revealed = revealMedia(() => detailsReady ? show.page : '');
  const mediaRevealReady = $derived(revealed());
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
    .map((release) => config.label(release.provider)))]);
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
  const movie = $derived(details?.format === 'MOVIE');
  let continuingSeries = $derived(
    Boolean(
      !movie && nextEpisodeRelease &&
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
  const taste = $derived(tastes.find((option) => option.value === discoveryVerdict) ?? tastes[0]);
  const canSave = $derived(!match?.conflict && Boolean(
    sources.length || libraryEntry || details?.provider || details?.metadata_id || details?.metadata_source
  ));
  const completed = $derived(Boolean(libraryEntry && librarySection(libraryEntry) === 'completed'));
  const facts = $derived(!details ? [] : [
    details.year,
    details.format && metadataLabel(details.format),
    details.status && metadataLabel(details.status),
    !movie && details.episode_count && `${details.episode_count} episodes`,
    details.duration && `${details.duration} min`,
    details.average_score && `★ ${details.average_score}%`,
    ...sources
  ].filter(Boolean));
  const canMarkCurrent = $derived.by(() => {
    if (!detailsReady || !details || !selectedId || completed || match?.conflict) return false;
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
    const selection = { show, day };
    detailsRetry;
    timelineOpen = false;
    page.scrollTop = 0;
    trailerError = '';
    watchError = '';
    untrack(() => void loader.load(selection.show.page, selection));
  });

  onDestroy(() => loader.clear());

  function focusPlay(button: HTMLElement) {
    if (!isTelevision() || button.matches(':disabled')) return;
    const active = document.activeElement;
    if (active !== document.body && active !== page?.querySelector('[data-mobile-back]')) return;
    button.focus({ preventScroll: true });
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

  function nextAiringLabel(): string {
    const airing = details?.next_airing_episode;
    if (!upcoming || !airing || airing.airingAt * 1000 !== airingAt) return '';
    return `Episode ${airing.episode} airs ${airingDate(airing.airingAt)}`;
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
      if (!isDesktop()) return await openTrailerPage(trailerTargetUrl);
      const image = details.trailer?.thumbnail || details.banner_image_url || posterUrl(details.image_url);
      await onPlayTrailer(trailerRequest(details.title || show.title, image));
    } catch (reason) {
      trailerError = errorMessage(reason);
    }
  }

  function episodeRequest(release: EpisodeRelease, download: ReleaseDownload) {
    return playbackRequest(details, {
      anilistId: show.anilist_id, slug: show.page, title: show.title, imageUrl: show.image_url, day, airingTime: show.time
    }, release, download);
  }

  async function playRelease(
    key: string,
    release: EpisodeRelease,
    download?: ReleaseDownload
  ) {
    if (!download) return;
    playingKey = key;
    try {
      await onPlay(episodeRequest(release, download));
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

  {#if loader.loading || (!detailsReady && !detailsError)}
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
  <section class="introduction media-placeholder relative isolate min-h-[42rem] overflow-hidden lg:min-h-[52rem]" aria-label="Show introduction">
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

    <div class="summary mx-auto flex min-h-[42rem] max-w-7xl items-end px-4 pb-40 pt-16 sm:px-6 sm:pt-24 md:pt-36 lg:min-h-[52rem] lg:px-12 lg:pb-64">
      <div class="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-4 sm:gap-7 md:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[13rem_minmax(0,1fr)]">
        <div class="mx-auto w-40 rounded-xl shadow-2xl shadow-black/35 md:w-full">
          <AnimePosterCard
            {...series}
            fallbackImageUrl={poster.fallbackImageUrl}
            verdict={discoveryVerdict}
            source={details.provider && config.label(details.provider)}
            airing={airingBadge(details.status ?? libraryEntry?.status, airingDateTimestamp(details.end_date) ?? libraryEntry?.finishedAt, airingNow())}
            reveal={mediaRevealReady}
            detail
          />
        </div>
        <div class="min-w-0 pb-2 drop-shadow-sm max-sm:[&_button]:max-w-full max-sm:[&_button]:whitespace-normal">
          <h1 class:text-reveal={Boolean(details)} class="max-w-4xl text-4xl font-semibold leading-[0.98] tracking-[-0.06em] wrap-anywhere sm:text-5xl lg:text-7xl">
            {decodeEntities(details.title)}
          </h1>
          <div class="text-reveal mt-4 space-y-3">
            <p class="text-sm leading-6 text-(--text)/75">{facts.join(' · ')}</p>
            {#if details.genres?.length}
              <div class="flex flex-wrap gap-2" aria-label="Genres">
                {#each details.genres.slice(0, 4) as genre (genre)}
                  <Badge class="bg-blue-500/22 text-blue-100 backdrop-blur">{genre}</Badge>
                {/each}
              </div>
            {/if}
            {#if airingAt}<AiringBar {airingAt} />{/if}
          </div>
          <div class="mt-6 grid max-w-2xl gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            {#if nextEpisodeRelease && nextEpisodeDownload}
              {@const placement = together.queue.placement(episodeRequest(nextEpisodeRelease, nextEpisodeDownload))}
              {@const action = placementButtons[placement]}
              {@const { heading, subject } = releaseLabels(details.format, nextEpisodeRelease.episode)}
              {@const title = decodeEntities(details.title || show.title)}
              {@const target = movie ? `movie: ${title}` : `${subject} of ${title}`}
              <Button
                {@attach focusPlay}
                size="lg"
                class="gap-2"
                disabled={Boolean(playingKey) || placement === 'queued'}
                aria-label={placement !== 'play' ? `${action.label}: ${target}` : nextEpisodeResumeAt
                  ? `Resume ${target} at ${formatPlaybackTime(nextEpisodeResumeAt)}`
                  : `${continuingSeries ? 'Continue with' : 'Play'} ${target}`}
                onclick={() => nextEpisodeRelease && void playRelease(nextEpisodeKey, nextEpisodeRelease, nextEpisodeDownload)}
              >
                {#if playingKey === nextEpisodeKey}<Spinner class="size-4 border-(--bg)/20 border-t-(--bg)" />{:else}<action.icon class="size-4" fill={placement === 'play' ? 'currentColor' : 'none'} />{/if}
                {#if placement !== 'play'}
                  {action.label} · {heading}
                {:else if nextEpisodeResumeAt}
                  Resume {subject} · {formatPlaybackTime(nextEpisodeResumeAt)}
                {:else}
                  {continuingSeries ? 'Continue' : 'Play'} {subject}
                {/if}
              </Button>
            {:else}
              <Button size="lg" class="gap-2" disabled><Play class="size-4" fill="currentColor" /> {movie ? 'Movie unavailable' : 'No episodes to play'}</Button>
            {/if}
            <Button variant="ghost" size="lg" class="gap-2 bg-(--bg-elevated)/72 backdrop-blur" onclick={() => void openTrailer()}>
              <Film class="size-4" /> Watch trailer
            </Button>
          </div>
          <div class="options mt-2 grid max-w-2xl grid-cols-3 gap-1 rounded-3xl bg-(--bg-elevated)/72 p-1.5 backdrop-blur sm:grid-cols-6" role="group" aria-label="Series options">
            <Button variant="ghost" class="{detailAction} {libraryEntry ? 'text-chart-1 hover:text-chart-1' : ''}" disabled={!canSave}
              aria-label={libraryEntry ? 'Remove from library' : 'Add to library'} title={libraryEntry ? 'Remove from library' : 'Add to library'}
              onclick={() => details && onToggleLibrary(details, show, day)}>
              {#if libraryEntry}<BookMarked /> In library{:else}<BookmarkPlus /> Add to library{/if}
            </Button>
            <Button variant="ghost" class="{detailAction} {completed ? 'text-emerald-400' : ''}" disabled={!canMarkCurrent} onclick={() => markWatched()}>
              <CheckCircle2 /> {completed ? 'Watched' : 'Mark watched'}
            </Button>
            <PersonalScoreButton
              series={{ ...series, malId: details.mal_id ?? undefined, episodes: details.episode_count }}
              entry={libraryEntry}
              detail
            />
            <Select type="single" value={taste.value} onValueChange={setDiscoveryVerdict}>
              <SelectTrigger class="{detailAction} [&>svg:nth-of-type(2)]:hidden" disabled={!canSave} aria-label={`Taste: ${taste.label}`}>
                <taste.icon class={taste.color} fill={taste.value === 'love' ? 'currentColor' : 'none'} />
                {taste.value === 'unknown' ? 'Your taste' : taste.label}
              </SelectTrigger>
              <SelectContent>
                {#each tastes as option (option.value)}
                  <SelectItem value={option.value}><span class="flex items-center gap-2"><option.icon class="size-4 {option.color}" fill={option.value === 'love' ? 'currentColor' : 'none'} /> {option.label}</span></SelectItem>
                {/each}
              </SelectContent>
            </Select>
            <Button variant="ghost" class={detailAction} disabled={!timeline} aria-haspopup="dialog" onclick={openTimeline}>
              <Milestone /> Timeline
            </Button>
            <Button variant="ghost" class={detailAction} aria-haspopup="dialog" onclick={() => together.openPicker(series)}>
              <Users /> Watch together
            </Button>
            <Button variant="ghost" class={detailAction} aria-haspopup="dialog" onclick={() => together.openPicker(series, 'sync')}>
              <Link /> {together.series.markFor(series) ? 'Synced' : 'Sync with a friend'}
            </Button>
          </div>
          {#if match?.conflict}
            <p class="mt-3 text-sm text-amber-400" role="status">
              This listing has a different AniList ID. Saving is disabled to protect your library progress.
            </p>
          {/if}
          {#if trailerError}<p class="text-reveal mt-3 text-sm text-red-500">{trailerError}</p>{/if}
          {#if !timelineOpen && watchError}<p class="mt-3 text-sm text-red-400" role="alert">{watchError}</p>{/if}
        </div>
      </div>
    </div>
  </section>

  <article class="relative z-10 mx-auto -mt-36 max-w-7xl px-5 pb-24 lg:-mt-48 lg:px-12">
    <ShowStory {details} {libraryEntry} />

    {#if details.providerWarnings?.length}
      <CatalogNotice kind="warning" title="Some releases could not be checked"
        description={details.providerWarnings.join(' ')} class="mt-8"
        actionLabel="Retry" onAction={() => (detailsRetry += 1)} />
    {/if}
    <EpisodeList
      {details} {libraryEntry} {premiere} airingLabel={nextAiringLabel()} {preferredQuality} {sourceSetup}
      {mediaRevealReady} {playingKey} {episodeRequest} {playRelease} {onToggleWatched}
    />
  </article>
  {/if}
</section>

<style>
  :global([data-television]) .introduction { min-height: 0; }
  :global([data-television]) .summary {
    min-height: 0;
    padding: 5rem 1rem 1rem;
  }
  :global([data-television]) .summary > div {
    grid-template-columns: 10rem minmax(0, 1fr);
    align-items: center;
    gap: 1.5rem;
  }
  :global([data-television]) .summary h1 { font-size: 2.25rem; }
  :global([data-television]) .options { grid-template-columns: repeat(7, minmax(0, 1fr)); }
  :global([data-television]) .options :global(button) { font-size: .75rem; }
  :global([data-television]) article { margin-top: 0; padding-inline: 1rem; }
</style>
