<script lang="ts">
  import SearchInput from '$lib/ui/input-group/SearchInput.svelte';
  import ContinueBar from '$lib/app/ContinueBar.svelte';
  import AnimatedProgress from '$lib/ui/progress/AnimatedProgress.svelte';
  import PersonalScoreButton from '$lib/ratings/components/PersonalScoreButton.svelte';
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import KeptPage, { whileShown } from '$lib/ui/layout/KeptPage.svelte';
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';
  import ShowDetailsPage from '$lib/pages/details/ShowDetailsPage.svelte';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { BookOpen, Check, Play, RotateCcw, Search } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Slider } from '$lib/ui/slider';
  import { Progress } from '$lib/ui/progress';
  import { isTelevision } from '$lib/backend/invoke';
  import { Spinner } from '$lib/ui/spinner';
  import { placementButtons } from '$lib/catalog/components/placement';
  import { airingNow, timeUntilAiring } from '$lib/catalog/components/AiringBar.svelte';
  import { currentSeason, posterSources } from '$lib/catalog/presentation';
  import { AIRING_GRACE_MS, airingCountdown, nextAiringTime } from '$lib/catalog/airing';
  import { scheduledProvider } from '$lib/catalog/media';
  import {
    isCaughtUp,
    isSeriesComplete,
    libraryAiringBadge,
    libraryProgress,
    librarySection,
    nextUnwatchedEpisode,
    watchedCount,
    watchingShows
  } from '$lib/library/selectors';
  import { lastUnfinishedEntry, resumePosition } from '$lib/library/resume';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { ratingSeries } from '$lib/ratings/model';
  import { getTogether } from '$lib/social/context';
  import { getRatings } from '$lib/ratings/store.svelte';
  import type {
    AniListSeasonShow,
    ScheduleResponse,
    ScheduleShow,
    ShowDetails
  } from '$lib/catalog/types';
  import type { LibraryProfile } from '$lib/library/profile-types';
  import type { LibraryEntry } from '$lib/library/types';
  import { errorMessage } from '$lib/shared/errors';
  import { localTimezone } from '$lib/shared/time';
  import { quickPlayRequest } from '$lib/player/episodes/playback-request';
  import { DetailNavigation } from '$lib/catalog/detail-navigation.svelte';
  import ProfileAvatar from '$lib/social/components/ProfileAvatar.svelte';
  import SourceSetupNotice from '$lib/catalog/components/SourceSetupNotice.svelte';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import type { CatalogDetailsActions, SeasonSources } from '$lib/catalog/contracts';

  let {
    loadSeason, onSeasonLoaded, loadIndex, loadSchedule, refreshLibraryShow,
    owner, onBrowse, onSetProgress, continueElsewhere = false,
    openSlug = '', onOpenConsumed = () => undefined, ...actions
  }: CatalogDetailsActions & SeasonSources & {
    onSeasonLoaded: (shows: AniListSeasonShow[]) => void;
    refreshLibraryShow: (entry: LibraryEntry, timezone: string) => Promise<ShowDetails | undefined>;
    owner?: LibraryProfile;
    onBrowse: () => void;
    onSetProgress: (slug: string, watchedCount: number) => void;
    continueElsewhere?: boolean;
  } = $props();

  const FIRST_ROW = 6;
  const ownerLabel = $derived(owner && `${owner.name}’s library`);
  const entries = $derived(actions.libraryEntries);
  const ratings = getRatings();
  const config = getProviderConfig();
  const together = getTogether();
  let progressFocus = $state<string>();
  let schedule = $state.raw<ScheduleResponse | null>(null);
  let listed = $state(false);
  const navigation = new DetailNavigation({
    index: () => loadIndex(),
    saved: id => {
      const match = entries.find(entry => entry.anilistId === id);
      return match && entryTarget(match);
    }
  });
  const selectedShow = $derived(navigation.show);
  let refreshing = $state(false);
  let query = $state('');
  let quickPlaySlug = $state('');
  let quickPlayError = $state<{ slug: string; message: string } | null>(null);
  let disposed = false;
  const requestedEntry = $derived(openSlug ? entries.find((item) => item.slug === openSlug) : undefined);
  const listing = $derived(!selectedShow && !requestedEntry);
  const listEntries = $derived.by(whileShown(() => listing, () => entries));
  let libraryShows = $derived(listEntries.filter((entry) => entry.following));
  const needsSchedule = $derived(libraryShows.some((entry) => !isSeriesComplete(entry) &&
    (entry.status === undefined || entry.status === 'RELEASING')));
  const scheduledPages = $derived(new Set(Object.values(schedule?.schedule ?? {})
    .flatMap((shows) => Array.isArray(shows) ? shows.map((show) => show?.page) : [])));
  const now = $derived.by(whileShown(() => listing, airingNow));
  const refreshShown = $derived.by(whileShown(() => listing, () => refreshing));
  let backlogShows = $derived.by(() =>
    listEntries
      .filter((entry) => librarySection(entry) === 'backlog')
      .toSorted((left, right) =>
        (right.checkedAt ?? right.updatedAt).localeCompare(left.checkedAt ?? left.updatedAt)
      )
  );
  let filteredLibraryShows = $derived(filterEntries(libraryShows, query));
  const withFriends = (entry: LibraryEntry) => together.series.markFor(entry) !== undefined;
  let filteredWatchingShows = $derived(
    watchingShows(filteredLibraryShows, now, scheduledPages).filter((entry) => !withFriends(entry))
  );
  let filteredFriendShows = $derived(filterEntries(listEntries, query).filter((entry) => {
    const section = librarySection(entry);
    return (section === 'watching' || section === 'backlog') && withFriends(entry);
  }));
  let filteredCompletedShows = $derived(
    filteredLibraryShows.filter((entry) => librarySection(entry) === 'completed')
  );
  let filteredBacklogShows = $derived(
    filterEntries(backlogShows, query).filter((entry) => !withFriends(entry))
  );
  const unfinished = $derived(continueElsewhere || query ? undefined : lastUnfinishedEntry(libraryShows));
  const progress = $derived(libraryProgress(listEntries));

  $effect.pre(() => {
    if (listing) listed = true;
  });

  onDestroy(() => {
    disposed = true;
    navigation.clear();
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
    const posters = [...new Set([...libraryShows, ...backlogShows])];
    if (!posters.length) return;
    if (posters.some(needsSeasonRefresh)) refreshSeasons();
    refreshing = true;
    const timezone = localTimezone();
    void Promise.allSettled(posters.map(entry => refreshPoster(entry, timezone))).finally(() => {
      if (!disposed) refreshing = false;
    });
  });

  function needsSeasonRefresh(entry: LibraryEntry) {
    return entry.anilistId && (!isSeriesComplete(entry) || !entry.finishedAt);
  }

  function refreshSeasons() {
    const current = currentSeason();
    const lastWeek = currentSeason(new Date(Date.now() - AIRING_GRACE_MS));
    const seasons = current.season === lastWeek.season ? [current] : [current, lastWeek];
    for (const { season, year } of seasons) {
      void loadSeason(season, year).then(result => {
        if (!disposed && result.provenance?.cache !== 'stale') onSeasonLoaded(result.shows);
      }).catch(() => undefined);
    }
  }

  async function refreshPoster(entry: LibraryEntry, timezone: string) {
    const details = await refreshLibraryShow(entry, timezone);
    if (!disposed && details) actions.onShowLoaded(details, scheduleShow(entry), entry.day);
  }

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

  function scheduleShow(entry: LibraryEntry, time = entry.airingTime): ScheduleShow {
    return {
      title: entry.title,
      page: entry.slug,
      image_url: entry.imageUrl,
      time: time ?? '',
      anilist_id: entry.anilistId
    };
  }

  function entryTarget(entry: LibraryEntry) {
    const scheduled = scheduledProvider(entry.slug, schedule);
    return { show: scheduleShow(entry, scheduled?.show.time), day: scheduled?.day };
  }

  function openEntry(entry: LibraryEntry) {
    const { show, day } = entryTarget(entry);
    navigation.open(show, day);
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

  async function playEpisode(entry: LibraryEntry, episode = nextUnwatchedEpisode(entry)) {
    if (!episode || quickPlaySlug) return;
    quickPlaySlug = entry.slug;
    quickPlayError = null;
    try {
      const details = await actions.loadShow(entry.slug, localTimezone(), entry.anilistId);
      if (disposed) return;
      if (Object.keys(details.episode).length) actions.onShowLoaded(details, scheduleShow(entry), entry.day);
      await actions.onPlay(quickPlayRequest(entry, details, episode, actions.preferredQuality));
    } catch (reason) {
      if (!disposed) quickPlayError = { slug: entry.slug, message: errorMessage(reason) };
    } finally {
      if (!disposed) quickPlaySlug = '';
    }
  }
</script>

{#snippet posterCard(entry: LibraryEntry, eager = false)}
  {@const completed = librarySection(entry) === 'completed'}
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
    source={config.pageLabel(entry.slug)}
    {eager}
    footerSpace={completed || aired ? 'mt-2 h-[clamp(1.75rem,14cqw,2.25rem)] max-sm:h-10 pointer-coarse:h-10' : 'mt-2 h-7'}
    onOpen={() => openEntry(entry)}
  >
    {#snippet footer()}
      {#if isTelevision() && aired}
        {@const watched = watchedCount(entry)}
        <div class="mt-1.5 grid gap-1">
          <Progress value={watched} max={aired} aria-label={`Progress for ${entry.title}`}
            class="h-1 [&_[data-slot=progress-indicator]]:bg-chart-1" />
          {#if nextEpisode && together.queue.placement({ slug: entry.slug, anilistId: entry.anilistId, episode: nextEpisode }) === 'play'}
            <Button data-remote-play data-remote-skip tabindex={-1} variant="surface" disabled={!!quickPlaySlug}
              class="relative z-10 flex h-5 items-center justify-center gap-1 text-[.6875rem] tabular-nums text-(--text)/80"
              aria-keyshortcuts="MediaPlay MediaPlayPause" aria-label={`Play episode ${nextEpisode} of ${entry.title}`}
              onclick={() => void playEpisode(entry)}>
              {#if quickPlaySlug === entry.slug}<Spinner class="size-3" />{:else}<Play class="size-2.5" fill="currentColor" />{/if}
              {watched} / {aired}
            </Button>
          {:else}
            <span class="h-5 text-[.6875rem] tabular-nums text-(--text)/75">{watched} / {aired}</span>
          {/if}
          {#if playError}<span class="text-xs text-red-500" role="alert">{playError}</span>{/if}
        </div>
      {:else if completed}
        <div id={progressId(entry)} class="mt-2">
          <PersonalScoreButton series={ratingSeries(entry)} />
        </div>
      {:else if aired}
        {@const watched = watchedCount(entry)}
        {@const caughtUp = isCaughtUp(entry)}
        {@const airingAt = caughtUp ? posterAiringTime(entry) : undefined}
        {@const countdown = airingCountdown(listing ? timeUntilAiring(airingAt) : untrack(() => timeUntilAiring(airingAt)))}
        <div id={progressId(entry)} class="relative z-10 mt-2 flex items-center gap-[4cqw] rounded-full bg-(--text)/8 pr-[clamp(0.5rem,5cqw,0.875rem)] text-[clamp(0.6875rem,5.8cqw,0.875rem)] font-medium whitespace-nowrap tabular-nums @max-[11rem]:gap-1">
          {#if nextEpisode}
            {@const placement = together.queue.placement({ slug: entry.slug, anilistId: entry.anilistId, episode: nextEpisode })}
            {@const action = placementButtons[placement]}
            {@const label = playError
              ? `Retry episode ${nextEpisode} of ${entry.title}`
              : placement !== 'play' ? `${action.label}: episode ${nextEpisode} of ${entry.title}`
              : resumeAt
                ? `Resume episode ${nextEpisode} of ${entry.title} at ${formatPlaybackTime(resumeAt)}`
                : `Play episode ${nextEpisode} of ${entry.title}`}
            <Button
              size="icon"
              variant={playError ? 'destructive' : 'default'}
              class="size-[clamp(1.625rem,14cqw,2.25rem)] rounded-full transition-colors max-sm:size-10 pointer-coarse:size-10 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-chart-1
                {playError ? '' : 'enabled:hover:bg-chart-1 enabled:hover:text-white focus-visible:bg-chart-1 focus-visible:text-white'}"
              disabled={Boolean(quickPlaySlug) || placement === 'queued'}
              aria-label={label}
              title={playError || label}
              onclick={() => void playEpisode(entry)}
            >
              {#if quickPlaySlug === entry.slug}
                <Spinner class="size-1/2 border-current/20 border-t-current" />
              {:else if playError}
                <RotateCcw class="size-1/2" />
              {:else}
                <action.icon class="size-[45%] {placement === 'play' ? 'translate-x-[6%]' : ''}" fill={placement === 'play' ? 'currentColor' : 'none'} />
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

{#snippet showSection(id: string, title: string, shows: LibraryEntry[], first = false)}
  {#if shows.length}
    <section class="not-first:mt-10" aria-labelledby="{id}-shows-title">
      <SectionHeader id="{id}-shows-title" {title} count="{shows.length} {shows.length === 1 ? 'show' : 'shows'}" />

      <div class="poster-layout poster-grid mt-5">
        {#each shows as entry, index (entry.anilistId ?? entry.slug)}
          {@render posterCard(entry, first && index < FIRST_ROW)}
        {/each}
      </div>
    </section>
  {/if}
{/snippet}

<main class="h-full min-h-0 overflow-hidden bg-(--bg) text-(--text)">
  {#if listing || listed}
    <KeptPage hidden={!listing}>
      <section class="h-full min-h-0 overflow-y-auto" aria-label={ownerLabel ?? 'My library'}>
        <ContextToolbar class="grid gap-4 sm:gap-8 {owner ? 'grid-cols-[fit-content(45%)_minmax(0,1fr)] sm:grid-cols-[fit-content(30%)_minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-1 sm:grid-cols-2'}">
          {#if owner}
            <p class="flex min-w-0 items-center gap-2 text-sm font-semibold" title={ownerLabel}>
              <ProfileAvatar profile={owner} class="size-7 text-xs max-sm:hidden" /><span class="truncate">{ownerLabel}</span>
            </p>
          {/if}
          <div class="min-w-0 w-full max-sm:absolute max-sm:inset-x-0 max-sm:bottom-0 max-sm:[&_.progress-track]:h-0.5 sm:max-w-sm">
            {#if progress.total}
              <AnimatedProgress
                value={progress.watched}
                max={progress.total}
                remaining={progress.remaining}
                valueLabel="watched"
                color="var(--chart-1)"
                loading={refreshShown}
                ariaLabel="Library progress"
                loadingText="Refreshing library progress"
              />
            {/if}
          </div>

          <SearchInput
            class="min-w-0 w-full justify-self-end sm:max-w-md"
            bind:value={query}
            placeholder="Search library and backlog"
            label="Search library and backlog shows"
            clearLabel="Clear library search"
          />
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
                  {#if actions.sourceSetup}<SourceSetupNotice setup={actions.sourceSetup} class="mt-8" />{/if}
                </div>
              </div>
            {/if}

            {#if unfinished?.resumePoint}
              {@const point = unfinished.resumePoint}
              {@const placement = together.queue.placement({ slug: unfinished.slug, anilistId: unfinished.anilistId, episode: point.episode })}
              <div class="poster-layout pt-6">
                <ContinueBar
                  eyebrow="Continue watching"
                  title={unfinished.title}
                  episode={point.episode}
                  imageUrl={unfinished.imageUrl}
                  position={point.position}
                  duration={point.duration ?? 0}
                  actionLabel={placement === 'play' ? 'Resume' : placementButtons[placement].label}
                  busy={quickPlaySlug === unfinished.slug || placement === 'queued'}
                  error={quickPlayError?.slug === unfinished.slug ? quickPlayError.message : ''}
                  onContinue={() => playEpisode(unfinished, point.episode)}
                />
              </div>
            {/if}
            {@render showSection('watching', 'Watching', filteredWatchingShows, true)}
            {@render showSection('friends', 'Synced with friends', filteredFriendShows)}
            {@render showSection('backlog', 'Backlog', filteredBacklogShows)}
            {@render showSection('completed', 'Completed', filteredCompletedShows)}
          {/if}
        </div>
      </section>
    </KeptPage>
  {/if}
  {#if selectedShow}
    <ShowDetailsPage
      {...actions}
      show={selectedShow}
      fallbackImageUrl={scheduledProvider(selectedShow.page, schedule)?.show.image_url}
      day={navigation.current?.day}
      onBack={navigation.back}
      onOpenRelation={navigation.related}
    />
  {/if}
</main>
