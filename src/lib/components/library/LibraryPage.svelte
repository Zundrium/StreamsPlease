<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { BookOpen, Check, Play, RotateCcw, Search, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput
  } from '$lib/components/ui/input-group';
  import { Slider } from '$lib/components/ui/slider';
  import { Spinner } from '$lib/components/ui/spinner';
  import ContinueBar from '$lib/components/player/ContinueBar.svelte';
  import AnimatedProgress from '$lib/components/shared/AnimatedProgress.svelte';
  import PersonalScoreButton from '$lib/components/ratings/PersonalScoreButton.svelte';
  import AnimePosterCard from '$lib/components/catalog/AnimePosterCard.svelte';
  import { airingNow, timeUntilAiring } from '$lib/components/catalog/AiringBar.svelte';
  import ContextToolbar from '$lib/components/shared/ContextToolbar.svelte';
  import SectionHeader from '$lib/components/shared/SectionHeader.svelte';
  import ShowDetailsPage from '$lib/components/catalog/ShowDetailsPage.svelte';
  import {
    CONFIRMED_MATCH_CONFIDENCE,
    currentSeason,
    loadProviderMappings,
    matchSubsPleaseShow,
    posterSources,
    preferredTitle,
    saveProviderMapping
  } from '$lib/catalog';
  import { AIRING_GRACE_MS, airingCountdown, nextAiringTime } from '$lib/catalog/airing';
  import type { LoadSeasonCatalog } from '$lib/catalog/season.svelte';
  import type { LoadSeriesLinks } from '$lib/catalog/series';
  import type { MarkSeriesWatched } from '$lib/catalog/contracts';
  import { playbackSource, preferredDownload, scheduledProvider } from '$lib/catalog/media';
  import { catalogPage } from '$lib/torrent/providers';
  import {
    isCaughtUp,
    isSeriesComplete,
    lastUnfinishedEntry,
    libraryAiringBadge,
    libraryEntryMatches,
    libraryProgress,
    librarySection,
    nextUnwatchedEpisode,
    resumePosition,
    watchedCount,
    watchingShows
  } from '$lib/library';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { ratingSeries } from '$lib/ratings/model';
  import { getTogether } from '$lib/social/context';
  import { getRatings } from '$lib/ratings/store.svelte';
  import type {
    AniListRelationNode,
    AniListSeasonShow,
    DayName,
    DiscoveryVerdict,
    EpisodePlaybackRequest,
    LibraryEntry,
    PlaybackQuality,
    SubsPleaseDownload,
    SubsPleaseIndexResponse,
    SubsPleaseRelease,
    SubsPleaseScheduleResponse,
    SubsPleaseScheduleShow,
    SubsPleaseShowResponse,
    TrailerPlaybackRequest
  } from '$lib/types';
  import { errorMessage } from '$lib/errors';
  import { localTimezone } from '$lib/time';


  let {
    entries,
    loadSeason,
    onSeasonLoaded,
    loadIndex,
    loadSchedule,
    loadShow,
    loadSeriesLinks,
    refreshLibraryShow,
    onPlay,
    onPlayTrailer,
    onBrowse,
    onToggleLibrary,
    onSetDiscoveryVerdict,
    onToggleWatched,
    onMarkSeriesWatched,
    onSetProgress,
    onShowLoaded,
    preferredQuality,
    continueElsewhere = false,
    openSlug = '',
    onOpenConsumed = () => undefined
  }: {
    entries: LibraryEntry[];
    loadSeason: LoadSeasonCatalog;
    loadSeriesLinks: LoadSeriesLinks;
    onSeasonLoaded: (shows: AniListSeasonShow[]) => void;
    loadIndex: () => Promise<SubsPleaseIndexResponse>;
    loadSchedule: (timezone: string) => Promise<SubsPleaseScheduleResponse>;
    refreshLibraryShow: (entry: LibraryEntry, timezone: string) => Promise<SubsPleaseShowResponse | undefined>;
    loadShow: (
      slug: string,
      timezone: string,
      anilistId?: number,
      includeMetadata?: boolean
    ) => Promise<SubsPleaseShowResponse>;
    onPlay: (request: EpisodePlaybackRequest) => Promise<void>;
    onPlayTrailer: (request: TrailerPlaybackRequest) => void | Promise<void>;
    onBrowse: () => void;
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
    onSetProgress: (slug: string, watchedCount: number) => void;
    onShowLoaded: (
      details: SubsPleaseShowResponse,
      show: SubsPleaseScheduleShow,
      day?: DayName
    ) => void;
    preferredQuality: PlaybackQuality;
    continueElsewhere?: boolean;
    openSlug?: string;
    onOpenConsumed?: () => void;
  } = $props();

  const ratings = getRatings();
  const together = getTogether();
  let progressFocus = $state<string>();
  let selectedShow = $state<SubsPleaseScheduleShow | null>(null);
  let schedule = $state<SubsPleaseScheduleResponse | null>(null);
  let selectedDay = $state<DayName | undefined>();
  let detailHistory = $state<Array<{ show: SubsPleaseScheduleShow; day?: DayName }>>([]);
  let refreshing = $state(false);
  let query = $state('');
  let quickPlaySlug = $state('');
  let quickPlayError = $state<{ slug: string; message: string } | null>(null);
  let relationGeneration = 0;
  let disposed = false;
  let libraryShows = $derived(entries.filter((entry) => entry.following));
  const needsSchedule = $derived(libraryShows.some((entry) => !isSeriesComplete(entry) &&
    (entry.status === undefined || entry.status === 'RELEASING')));
  const scheduledPages = $derived(new Set(Object.values(schedule?.schedule ?? {})
    .flatMap((shows) => Array.isArray(shows) ? shows.map((show) => show?.page) : [])));
  const requestedEntry = $derived(openSlug ? entries.find((item) => item.slug === openSlug) : undefined);
  const now = $derived(airingNow());
  let backlogShows = $derived.by(() =>
    entries
      .filter((entry) => librarySection(entry) === 'backlog')
      .toSorted((left, right) =>
        (right.checkedAt ?? right.updatedAt).localeCompare(left.checkedAt ?? left.updatedAt)
      )
  );
  let filteredLibraryShows = $derived(filterEntries(libraryShows, query));
  const withFriends = (entry: LibraryEntry) => together.synced(entry) !== undefined;
  let filteredWatchingShows = $derived(
    watchingShows(filteredLibraryShows, now, scheduledPages).filter((entry) => !withFriends(entry))
  );
  let filteredFriendShows = $derived(filterEntries(entries, query).filter((entry) => {
    const section = librarySection(entry);
    return (section === 'watching' || section === 'backlog') && withFriends(entry);
  }));
  let filteredCompletedShows = $derived(
    filteredLibraryShows.filter((entry) => librarySection(entry) === 'completed')
  );
  let filteredBacklogShows = $derived(
    filterEntries(backlogShows, query).filter((entry) => !withFriends(entry))
  );
  let selectedLibraryEntry = $derived(
    selectedShow
      ? entries.find(
          (entry) =>
            entry.following &&
            libraryEntryMatches(entry, selectedShow?.anilist_id, selectedShow?.page)
        )
      : undefined
  );
  let selectedDiscoveryVerdict = $derived(
    selectedShow
      ? entries.find((entry) =>
          libraryEntryMatches(entry, selectedShow?.anilist_id, selectedShow?.page)
        )?.discoveryVerdict
      : undefined
  );
  const unfinished = $derived(continueElsewhere || query ? undefined : lastUnfinishedEntry(libraryShows));
  const progress = $derived(libraryProgress(entries));

  onDestroy(() => {
    disposed = true;
    relationGeneration += 1;
  });

  $effect(() => {
    if (!needsSchedule) return;
    let cancelled = false;
    void loadSchedule(localTimezone()).then((result) => {
      if (!cancelled) schedule = result;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      schedule = null;
    };
  });

  onMount(() => {
    const posterShows = [...new Set([...libraryShows, ...backlogShows])];
    if (!posterShows.length) return;
    let cancelled = false;
    const timezone = localTimezone();
    const current = currentSeason();
    const lastWeek = currentSeason(new Date(Date.now() - AIRING_GRACE_MS));
    const seasons = current.season === lastWeek.season ? [current] : [current, lastWeek];
    if (posterShows.some((entry) => entry.anilistId && (!isSeriesComplete(entry) || !entry.finishedAt))) {
      for (const { season, year } of seasons) {
        void loadSeason(season, year).then((result) => {
          if (!cancelled && result.provenance?.cache !== 'stale') onSeasonLoaded(result.shows);
        }).catch(() => undefined);
      }
    }
    refreshing = true;
    void Promise.allSettled(
      posterShows.map(async (entry) => {
        const details = await refreshLibraryShow(entry, timezone);
        if (!cancelled && details) {
          onShowLoaded(details, scheduleShow(entry), entry.day);
        }
      })
    ).finally(() => {
      if (!cancelled) refreshing = false;
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!requestedEntry) return;
    openEntry(requestedEntry);
    onOpenConsumed();
  });

  function filterEntries(items: LibraryEntry[], value: string): LibraryEntry[] {
    const term = value.trim().toLocaleLowerCase();
    if (!term) return items;
    return items.filter((entry) =>
      [entry.title, ...(entry.genres ?? [])].some((text) =>
        text.toLocaleLowerCase().includes(term)
      )
    );
  }

  function posterAiringTime(entry: LibraryEntry): number | undefined {
    const scheduled = scheduledProvider(entry.slug, schedule);
    return nextAiringTime({
      status: entry.status,
      airingAt: entry.nextAiringAt,
      day: scheduled?.day,
      time: scheduled?.show.time
    });
  }

  function scheduleShow(entry: LibraryEntry, time = entry.airingTime): SubsPleaseScheduleShow {
    return {
      title: entry.title,
      page: entry.slug,
      image_url: entry.imageUrl,
      time: time ?? '',
      anilist_id: entry.anilistId,
      subsplease_id: entry.subspleaseId
    };
  }

  function openEntry(entry: LibraryEntry) {
    relationGeneration += 1;
    detailHistory = [];
    const scheduled = scheduledProvider(entry.slug, schedule);
    selectedDay = scheduled?.day;
    selectedShow = scheduleShow(entry, scheduled?.show.time);
  }

  function progressId(entry: LibraryEntry) {
    return `library-progress-${entry.anilistId ?? entry.slug}`;
  }

  function commitProgress(entry: LibraryEntry, watched: number) {
    const id = progressId(entry);
    if (document.getElementById(id)?.querySelector('[role="slider"]:focus-visible')) progressFocus = id;
    onSetProgress(entry.slug, watched);
  }

  $effect(() => {
    if (!progressFocus || ratings.dialog) return;
    document.getElementById(progressFocus)?.querySelector<HTMLElement>('[role="slider"], :scope > button:only-child')?.focus();
    progressFocus = undefined;
  });

  function goBack() {
    relationGeneration += 1;
    const previous = detailHistory.at(-1);
    if (previous) {
      detailHistory = detailHistory.slice(0, -1);
      selectedShow = previous.show;
      selectedDay = previous.day;
      return;
    }
    selectedShow = null;
    selectedDay = undefined;
  }

  async function openRelatedShow(media: AniListRelationNode): Promise<void> {
    const generation = ++relationGeneration;
    let nextShow: SubsPleaseScheduleShow;
    let nextDay: DayName | undefined;
    const libraryMatch = entries.find((entry) => entry.anilistId === media.id);

    if (libraryMatch) {
      const scheduled = scheduledProvider(libraryMatch.slug, schedule);
      nextShow = scheduleShow(libraryMatch, scheduled?.show.time);
      nextDay = scheduled?.day;
    } else {
      const providerIndex = await loadIndex().catch(() => ({ shows: [] }));
      if (disposed || generation !== relationGeneration) return;
      const match = matchSubsPleaseShow(media, providerIndex.shows, loadProviderMappings());
      const page = match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE ? match.provider.page : undefined;
      if (page) saveProviderMapping(media.id, page);
      nextShow = {
        title: preferredTitle(media),
        page: page ?? catalogPage(media.id),
        image_url: media.coverImage?.extraLarge ?? media.coverImage?.large ?? '',
        time: '',
        anilist_id: media.id
      };
      nextDay = undefined;
    }

    if (disposed || generation !== relationGeneration) return;
    if (selectedShow) {
      detailHistory = [...detailHistory, { show: selectedShow, day: selectedDay }];
    }
    selectedShow = nextShow;
    selectedDay = nextDay;
  }

  async function playEpisode(entry: LibraryEntry, episode = nextUnwatchedEpisode(entry)): Promise<void> {
    if (!episode || quickPlaySlug) return;

    quickPlaySlug = entry.slug;
    quickPlayError = null;
    try {
      const timezone = localTimezone();
      const show = scheduleShow(entry);
      const details = await loadShow(entry.slug, timezone, entry.anilistId);
      if (disposed) return;
      if (Object.keys(details.episode).length) onShowLoaded(details, show, entry.day);
      const release = Object.values(details.episode).find((item) => item.episode === episode);
      if (!release) throw new Error(`Episode ${episode} is no longer available.`);
      const download = preferredDownload(release, preferredQuality);
      if (!download?.magnet) throw new Error(`Episode ${episode} has no playable release.`);

      await onPlay({
        anilistId: details.metadata_id ?? entry.anilistId,
        slug: details.slug || entry.slug,
        title: details.title || entry.title,
        imageUrl: details.image_url || entry.imageUrl,
        episode: release.episode,
        ...playbackSource(release, download),
        day: entry.day,
        airingTime: entry.airingTime
      });
    } catch (reason) {
      quickPlayError = {
        slug: entry.slug,
        message: errorMessage(reason)
      };
    } finally {
      quickPlaySlug = '';
    }
  }

</script>

{#snippet posterCard(entry: LibraryEntry)}
  {@const completed = librarySection(entry) === 'completed'}
  {@const watched = watchedCount(entry)}
  {@const aired = entry.availableEpisodes.length}
  {@const nextEpisode = nextUnwatchedEpisode(entry)}
  {@const resumeAt = nextEpisode ? resumePosition(entry, nextEpisode) : 0}
  {@const playError = quickPlayError?.slug === entry.slug ? quickPlayError.message : ''}
  <AnimePosterCard
    title={entry.title}
    slug={entry.slug}
    anilistId={entry.anilistId}
    {...posterSources(entry.imageUrl, scheduledProvider(entry.slug, schedule)?.show.image_url)}
    verdict={entry.discoveryVerdict}
    airing={completed ? undefined : libraryAiringBadge(entry, now, scheduledPages)}
    subsplease={Boolean(entry.subspleaseId || scheduledPages.has(entry.slug))}
    onOpen={() => openEntry(entry)}
  >
    {#snippet footer()}
      {#if completed}
        <div id={progressId(entry)} class="mt-2">
          <PersonalScoreButton series={ratingSeries(entry)} />
        </div>
      {:else if aired}
        {@const caughtUp = isCaughtUp(entry)}
        {@const airingAt = caughtUp ? posterAiringTime(entry) : undefined}
        {@const countdown = airingCountdown(timeUntilAiring(airingAt))}
        <div id={progressId(entry)} class="relative z-10 mt-2 flex items-center gap-[4cqw] rounded-full bg-(--text)/8 pr-[clamp(0.5rem,5cqw,0.875rem)] text-[clamp(0.6875rem,5.8cqw,0.875rem)] font-medium whitespace-nowrap tabular-nums @max-[11rem]:gap-1">
          {#if nextEpisode}
            {@const label = playError
              ? `Retry episode ${nextEpisode} of ${entry.title}`
              : resumeAt
                ? `Resume episode ${nextEpisode} of ${entry.title} at ${formatPlaybackTime(resumeAt)}`
                : `Play episode ${nextEpisode} of ${entry.title}`}
            <Button
              size="icon"
              variant={playError ? 'destructive' : 'default'}
              class="size-[clamp(1.625rem,14cqw,2.25rem)] rounded-full transition-colors max-sm:size-10 pointer-coarse:size-10 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chart-1
                {playError ? '' : 'enabled:hover:bg-chart-1 enabled:hover:text-white focus-visible:bg-chart-1 focus-visible:text-white'}"
              disabled={Boolean(quickPlaySlug)}
              aria-label={label}
              title={playError || label}
              onclick={() => void playEpisode(entry)}
            >
              {#if quickPlaySlug === entry.slug}
                <Spinner class="size-1/2 border-current/20 border-t-current" />
              {:else if playError}
                <RotateCcw class="size-1/2" />
              {:else}
                <Play class="size-[45%] translate-x-[6%]" fill="currentColor" />
              {/if}
            </Button>
            {#if playError}
              <span class="sr-only" role="alert">{entry.title}: {playError}</span>
            {/if}
          {:else}
            <span class="grid size-[clamp(1.625rem,14cqw,2.25rem)] shrink-0 place-items-center rounded-full bg-emerald-600 text-white max-sm:size-10 pointer-coarse:size-10" aria-hidden="true">
              <Check class="size-1/2" strokeWidth={2.5} />
            </span>
          {/if}
          <Slider
            type="single"
            value={watched}
            max={aired}
            step={1}
            aria-label={`Progress for ${entry.title}: ${watched} of ${aired} watched`}
            class="h-7 min-w-0 flex-1 cursor-pointer max-sm:h-10 pointer-coarse:h-10 [&_[data-slot=slider-track]]:h-1 [&_[data-slot=slider-range]]:bg-chart-1 [&_[data-slot=slider-thumb]]:size-2.5 [&_[data-slot=slider-thumb]]:bg-(--text)"
            onValueCommit={(value) => commitProgress(entry, Number(value))}
          />
          {#if airingAt && countdown}
            <time class="tracking-tight text-(--text)/80" role="timer" datetime={new Date(airingAt).toISOString()} title={new Date(airingAt).toLocaleString()}><span class="@max-[12rem]:sr-only">Next in </span>{countdown}</time>
          {:else if caughtUp}
            <span class="text-(--text)/70">Up to date</span>
          {:else}
            <span class="text-(--text)/70" title={`${aired - watched} left`}>{watched} / {aired}</span>
          {/if}
        </div>
      {:else}
        <span class="mt-2 grid min-h-7 place-items-center text-xs text-(--text)/65">Episodes TBA</span>
      {/if}
    {/snippet}
  </AnimePosterCard>
{/snippet}

{#snippet showSection(id: string, title: string, shows: LibraryEntry[])}
  {#if shows.length}
    <section class="not-first:mt-10" aria-labelledby="{id}-shows-title">
      <SectionHeader id="{id}-shows-title" {title} count="{shows.length} {shows.length === 1 ? 'show' : 'shows'}" />

      <div class="poster-layout poster-grid mt-5 xl:grid-cols-6">
        {#each shows as entry (entry.anilistId ?? entry.slug)}
          {@render posterCard(entry)}
        {/each}
      </div>
    </section>
  {/if}
{/snippet}

<main class="h-full min-h-0 overflow-hidden bg-(--bg) text-(--text)">
  {#if selectedShow}
    <ShowDetailsPage
      show={selectedShow}
      {loadSeriesLinks}
      libraryEntries={entries}
      fallbackImageUrl={scheduledProvider(selectedShow.page, schedule)?.show.image_url}
      day={selectedDay}
      libraryEntry={selectedLibraryEntry}
      discoveryVerdict={selectedDiscoveryVerdict}
      {loadShow}
      onBack={goBack}
      {onPlay}
      {onPlayTrailer}
      {onToggleLibrary}
      {onSetDiscoveryVerdict}
      {onToggleWatched}
      {onMarkSeriesWatched}
      {onShowLoaded}
      onOpenRelation={openRelatedShow}
      {preferredQuality}
    />
  {:else if !requestedEntry}
    <section class="h-full min-h-0 overflow-y-auto" aria-label="My library">
      <ContextToolbar class="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-8">
        <div class="min-w-0 w-full max-sm:absolute max-sm:inset-x-0 max-sm:bottom-0 max-sm:[&_.progress-track]:h-0.5 sm:max-w-sm">
          {#if progress.total}
            <AnimatedProgress
              value={progress.watched}
              max={progress.total}
              remaining={progress.remaining}
              valueLabel="watched"
              color="var(--chart-1)"
              loading={refreshing}
              ariaLabel="Library progress"
              loadingText="Refreshing library progress"
            />
          {/if}
        </div>

        <InputGroup class="min-w-0 w-full justify-self-end sm:max-w-md">
          <InputGroupAddon><Search class="size-4" /></InputGroupAddon>
          <InputGroupInput bind:value={query} placeholder="Search library and backlog" aria-label="Search library and backlog shows" />
          {#if query}
            <InputGroupAddon align="inline-end">
              <button type="button" aria-label="Clear library search" class="grid size-6 place-items-center" onclick={() => (query = '')}>
                <X class="size-3.5" />
              </button>
            </InputGroupAddon>
          {/if}
        </InputGroup>
      </ContextToolbar>

      <div class="pb-24">
        {#if query && filteredLibraryShows.length === 0 && filteredBacklogShows.length === 0 && filteredFriendShows.length === 0}
          <div class="poster-layout grid min-h-[45vh] place-items-center text-center">
            <div class="max-w-sm">
              <Search class="mx-auto size-8 text-(--text)/25" />
              <h2 class="mt-4 text-lg font-medium">No shows found</h2>
              <p class="mt-2 text-sm text-(--text)/42">Try a different title or genre.</p>
            </div>
          </div>
        {:else}
          {#if !query && !libraryShows.length}
            <div class="poster-layout grid min-h-[28vh] place-items-center pt-8 text-center">
              <div class="max-w-md">
                <span class="mx-auto grid size-16 place-items-center rounded-full bg-(--text)/6"><BookOpen class="size-7 text-(--text)/45" /></span>
                <h2 class="mt-5 text-2xl font-semibold tracking-[-0.04em]">Your library is still empty</h2>
                <p class="mt-2 text-sm leading-6 text-(--text)/45">
                  {#if backlogShows.length}
                    Open a backlog show below to add it to your library and track its episodes.
                  {:else}
                    Find a series in Search or Discovery and add it here to track its episodes.
                  {/if}
                </p>
                <Button class="mt-6 gap-2" onclick={onBrowse}><Play class="size-4" fill="currentColor" /> Start discovering</Button>
              </div>
            </div>
          {/if}

          {#if unfinished?.resumePoint}
            {@const point = unfinished.resumePoint}
            <div class="poster-layout pt-6">
              <ContinueBar
                eyebrow="Continue watching"
                title={unfinished.title}
                episode={point.episode}
                imageUrl={unfinished.imageUrl}
                position={point.position}
                duration={point.duration ?? 0}
                actionLabel="Resume"
                busy={quickPlaySlug === unfinished.slug}
                error={quickPlayError?.slug === unfinished.slug ? quickPlayError.message : ''}
                onContinue={() => playEpisode(unfinished, point.episode)}
              />
            </div>
          {/if}
          {@render showSection('watching', 'Watching', filteredWatchingShows)}
          {@render showSection('friends', 'Synced with friends', filteredFriendShows)}
          {@render showSection('backlog', 'Backlog', filteredBacklogShows)}
          {@render showSection('completed', 'Completed', filteredCompletedShows)}
        {/if}
      </div>
    </section>
  {/if}
</main>
