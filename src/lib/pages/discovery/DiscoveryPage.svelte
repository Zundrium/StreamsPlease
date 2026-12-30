<script lang="ts">
  import AnimatedProgress from '$lib/ui/progress/AnimatedProgress.svelte';
  import CatalogLoading from '$lib/catalog/components/CatalogLoading.svelte';
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import ScheduleWarning from '$lib/catalog/components/ScheduleWarning.svelte';
  import SeasonNavigator from '$lib/catalog/components/SeasonNavigator.svelte';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import SeriesMenu from '$lib/social/components/SeriesMenu.svelte';
  import WatchingBadge from '$lib/social/components/WatchingBadge.svelte';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import CatalogStatusBadge from '$lib/catalog/components/CatalogStatusBadge.svelte';
  import DiscoveryReactions from '$lib/pages/discovery/DiscoveryReactions.svelte';
  import DiscoveryTrailer from '$lib/pages/discovery/DiscoveryTrailer.svelte';
  import { onMount, untrack } from 'svelte';
  import { crossfade } from 'svelte/transition';
  import { Check, CheckCircle2, Clock3, Film, Heart, RefreshCw, Sparkles } from '@lucide/svelte';
  import { Badge } from '$lib/ui/badge';
  import { Button } from '$lib/ui/button';
  import { Switch } from '$lib/ui/switch';
  import { Tabs, TabsList, TabsTrigger } from '$lib/ui/tabs';
  import { isDesktop } from '$lib/backend/invoke';
  import {
    currentSeason,
    decodeEntities,
    metadataLabel,
    posterUrl,
    preferredTitle,
    seasonLabel,
    seasonOrdinal,
    shiftSeason
  } from '$lib/catalog/presentation';
  import { loadProviderMappings, saveProviderMapping } from '$lib/catalog/matching';
  import { createSeasonCatalog } from '$lib/catalog/season.svelte';
  import { catalogSourceLabel, type CatalogProvenance, type CatalogSearchResponse } from '$lib/catalog/providers';
  import {
    candidateKey,
    candidateTiming,
    toAiringCandidate,
    toRecommendationCandidate,
    type DiscoveryCandidate,
    type DiscoveryMode
  } from '$lib/discovery/airing';
  import { createRecommendationDiscovery } from '$lib/discovery/recommendations.svelte';
  import {
    filterReviewedRecommendations,
    matchAvailableRecommendations,
    mergeRecommendationDetails
  } from '$lib/discovery/recommendations';
  import { matchLibrarySeries, matchLibraryShow } from '$lib/library/identity';
  import { catalogPage } from '$lib/torrent/providers';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import type { CatalogMedia, DayName, ScheduleShow, ShowDetails } from '$lib/catalog/types';
  import type { DiscoveryVerdict, LibraryEntry } from '$lib/library/types';
  import { localTimezone } from '$lib/shared/time';
  import type { CatalogDetailsActions, SeasonSources } from '$lib/catalog/contracts';
  import { ShowDetailsLoader } from '$lib/catalog/show-details.svelte';
  import { mediaRevealReady as revealMedia } from '$lib/ui/media/reveal.svelte';

  let {
    archiveEnabled,
    loadSeason,
    loadRecommendations,
    loadIndex,
    loadSchedule,
    loadShow,
    libraryEntries,
    onDecide,
    onOpenLibrary,
    onPlayTrailer,
    onCloseTrailer
  }: SeasonSources & {
    archiveEnabled: boolean;
    loadRecommendations: (ids: number[]) => Promise<CatalogSearchResponse>;
    loadShow: CatalogDetailsActions['loadShow'];
    libraryEntries: LibraryEntry[];
    onDecide: (
      details: ShowDetails,
      show: ScheduleShow,
      day: DayName | undefined,
      verdict: DiscoveryVerdict
    ) => void | Promise<void>;
    onOpenLibrary: () => void;
    onPlayTrailer: CatalogDetailsActions['onPlayTrailer'];
    onCloseTrailer: () => void | Promise<void>;
  } = $props();

  const [sendCandidate, receiveCandidate] = crossfade({
    duration: () =>
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 0
        : 280
  });

  const config = getProviderConfig();
  const timezone = localTimezone();
  const initialSeason = currentSeason();
  const furthestSeason = shiftSeason(initialSeason.season, initialSeason.year, 1);

  const seasonCatalog = createSeasonCatalog({
    loadSeason: (season, year) => loadSeason(season, year),
    loadIndex: () => loadIndex(),
    loadSchedule: (requestedTimezone) => loadSchedule(requestedTimezone),
    timezone,
    initialSeason
  });
  const recommendationDiscovery = createRecommendationDiscovery((ids) =>
    loadRecommendations(ids)
  );

  let selectedSeason = $derived(seasonCatalog.season);
  let selectedYear = $derived(seasonCatalog.year);
  let discoveryMode = $state<DiscoveryMode>('airing');
  let detailsRetry = $state(0);
  let autoplay = $state(false);
  let trailerRevision = $state(0);
  let excludedCandidates = $state<string[]>([]);
  let discoveryPageElement = $state<HTMLElement | null>(null);
  let decisionPending = $state(false);

  let selectedIsCurrentSeason = $derived(
    selectedSeason === initialSeason.season && selectedYear === initialSeason.year
  );
  let canMoveNext = $derived(
    seasonOrdinal(selectedSeason, selectedYear) <
      seasonOrdinal(furthestSeason.season, furthestSeason.year)
  );
  function catalogCandidate<T extends CatalogMedia>(anime: T) {
    return { anime, provider: { page: catalogPage(anime.id), title: preferredTitle(anime) }, confidence: 1 };
  }

  const seasonMatches = $derived(archiveEnabled
    ? seasonCatalog.seasonMatches
    : (seasonCatalog.catalog?.shows ?? []).map(catalogCandidate));
  let allAiringCandidates = $derived.by((): DiscoveryCandidate[] =>
    seasonMatches.flatMap((match) => {
      const candidate = toAiringCandidate(match, selectedSeason, selectedYear);
      return candidate ? [candidate] : [];
    })
  );
  let eligibleAiringCandidates = $derived(
    allAiringCandidates.filter(candidate => !excludedCandidates.includes(candidateKey(candidate)))
  );
  let airingCandidates = $derived(eligibleAiringCandidates.filter(({ anime, show }) =>
    !matchLibrarySeries(libraryEntries, anime.id, show.page).entry?.discoveryVerdict
  ));
  let recommendationSources = $derived.by(() =>
    archiveEnabled ? matchAvailableRecommendations(
      recommendationDiscovery.catalog?.results ?? [],
      seasonCatalog.providerIndex?.shows ?? [],
      loadProviderMappings()
    ) : (recommendationDiscovery.catalog?.results ?? []).map(catalogCandidate)
  );
  let availableRecommendationMatches = $derived(recommendationSources.filter(match =>
    !excludedCandidates.includes(candidateKey(toRecommendationCandidate(match)))
  ));
  let recommendationMatches = $derived.by(() =>
    filterReviewedRecommendations(availableRecommendationMatches, libraryEntries)
  );
  let eligibleRecommendationCandidates = $derived(
    availableRecommendationMatches.map(toRecommendationCandidate)
  );
  let recommendationCandidates = $derived(recommendationMatches.map(toRecommendationCandidate));
  let eligibleCandidates = $derived(
    discoveryMode === 'airing' ? eligibleAiringCandidates : eligibleRecommendationCandidates
  );
  let candidates = $derived(
    discoveryMode === 'airing' ? airingCandidates : recommendationCandidates
  );
  let recommendationRequestReady = $derived(recommendationDiscovery.seedIds.length > 0);
  let discoveryLoading = $derived(
    discoveryMode === 'airing'
      ? seasonCatalog.catalogLoading || seasonCatalog.providerLoading
      : recommendationRequestReady &&
        (recommendationDiscovery.loading || seasonCatalog.providerLoading)
  );
  let discoveryError = $derived(
    discoveryMode === 'airing'
      ? seasonCatalog.catalogError || seasonCatalog.providerError
      : recommendationRequestReady
        ? recommendationDiscovery.error || seasonCatalog.providerError
        : ''
  );
  let activeProvenance = $derived<CatalogProvenance | undefined>(
    discoveryMode === 'airing'
      ? seasonCatalog.catalog?.provenance
      : recommendationDiscovery.catalog?.provenance
  );
  let activeCacheWarning = $derived(
    discoveryMode === 'airing'
      ? seasonCatalog.catalog?.cacheWarning
      : recommendationDiscovery.catalog?.cacheWarning
  );
  let currentCandidate = $derived(candidates[0]);
  let currentCandidateKey = $derived(candidateKey(currentCandidate));
  const loader = new ShowDetailsLoader<DiscoveryCandidate>({
    request: requestCandidateDetails,
    keepPrevious: true,
    accept(candidate, details) {
      const sequel = candidate.mode === 'airing' && details.has_series_prequel;
      if (!sequel && !matchLibraryShow(libraryEntries, details, candidate.show).conflict) return true;
      excludedCandidates = [...excludedCandidates, candidateKey(candidate)];
      return false;
    }
  });
  const presentedCandidate = $derived(loader.presented?.item);
  const presentedCandidateKey = $derived(loader.presented?.key ?? '');
  const details = $derived(loader.presented?.details);
  const episodeSources = $derived([...new Set(Object.values(details?.episode ?? {})
    .map((release) => config.label(release.provider)))].join(' · '));
  const presentedDetailsReady = $derived(loader.presented !== null);
  const detailsReady = $derived(!loader.loading && presentedDetailsReady && currentCandidateKey === presentedCandidateKey);
  const candidateTransitioning = $derived(Boolean(currentCandidateKey) && currentCandidateKey !== presentedCandidateKey);
  const visibleDetailsError = $derived(loader.errorFor(currentCandidateKey));
  const revealed = revealMedia(() => presentedCandidateKey);
  const mediaRevealReady = $derived(revealed());
  let reviewedCount = $derived(eligibleCandidates.length - candidates.length);
  let progressRevealReady = $derived(
    !discoveryLoading && !discoveryError && eligibleCandidates.length > 0
  );

  onMount(() => {
    void seasonCatalog.load();
    return () => {
      loader.clear();
      seasonCatalog.dispose();
      recommendationDiscovery.dispose();
    };
  });

  $effect(() => {
    const page = discoveryPageElement;
    discoveryMode;
    selectedSeason;
    selectedYear;
    if (!page) return;

    page.scrollTop = 0;
    const frame = window.requestAnimationFrame(() => {
      page.scrollTop = 0;
    });
    return () => window.cancelAnimationFrame(frame);
  });

  $effect(() => {
    const candidate = currentCandidate;
    detailsRetry;
    untrack(() => {
      if (candidate) return void loader.load(candidateKey(candidate), candidate);
      if (loader.presented) void onCloseTrailer();
      loader.clear();
    });
  });

  async function requestCandidateDetails(candidate: DiscoveryCandidate) {
    const next = await loadShow(candidate.show.page, timezone, candidate.anime.id, candidate.mode === 'airing');
    if (candidate.mode !== 'recommendations') return next;
    return mergeRecommendationDetails(next, candidate.anime, recommendationDiscovery.catalog?.provenance?.label);
  }

  function selectDiscoveryMode(value: string): void {
    if (value !== 'airing' && value !== 'recommendations') return;
    if (value === discoveryMode) return;
    trailerRevision += 1;
    discoveryMode = value;
    if (value === 'recommendations') {
      void recommendationDiscovery.enter(libraryEntries);
    } else {
      recommendationDiscovery.leave();
    }
    void onCloseTrailer();
  }

  function refreshRecommendations(): void {
    if (discoveryMode !== 'recommendations') return;
    trailerRevision += 1;
    void onCloseTrailer();
    void recommendationDiscovery.refresh(libraryEntries);
  }

  function moveSeason(amount: number): void {
    if (amount > 0 && !canMoveNext) return;
    const next = shiftSeason(selectedSeason, selectedYear, amount);
    if (
      seasonOrdinal(next.season, next.year) >
      seasonOrdinal(furthestSeason.season, furthestSeason.year)
    ) {
      return;
    }
    seasonCatalog.selectSeason(next.season, next.year);
  }

  async function decide(verdict: DiscoveryVerdict) {
    const candidate = presentedCandidate;
    const selectedDetails = details;
    if (!candidate || !selectedDetails || !detailsReady || decisionPending) return;
    decisionPending = true;
    if (archiveEnabled) saveProviderMapping(candidate.anime.id, candidate.show);
    try {
      await Promise.all([
        onDecide(selectedDetails, candidate.show, candidate.day, verdict),
        !autoplay && isDesktop() ? onCloseTrailer() : undefined
      ]);
    } finally {
      decisionPending = false;
    }
  }
</script>

<main
  bind:this={discoveryPageElement}
  class="h-full min-h-0 overflow-x-clip overflow-y-auto text-(--text)"
  style="overflow-anchor: none"
  data-content-state={discoveryError || visibleDetailsError ? 'error' : discoveryLoading || (currentCandidate && !detailsReady) ? 'loading' : mediaRevealReady ? 'media-enabled' : 'text-ready'}
  aria-label="Discover anime"
>
  <ContextToolbar class="grid h-auto min-h-16 grid-cols-[minmax(0,1fr)_auto] gap-3 py-3 md:h-16 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-4 md:py-0 lg:gap-8">
    <div class="col-start-1 flex min-w-0 w-full max-w-sm items-center gap-2 justify-self-start md:row-start-1">
      {#if !discoveryError && (discoveryLoading || eligibleCandidates.length)}
        <AnimatedProgress
          value={reviewedCount}
          max={eligibleCandidates.length}
          remaining={candidates.length}
          valueLabel="checked"
          color="var(--chart-4)"
          loading={!progressRevealReady}
          ariaLabel="Discovery progress"
          loadingText="Loading discovery progress"
        />
      {/if}
      {#if discoveryMode === 'recommendations' && recommendationRequestReady}
        <Button
          variant="ghost"
          size="icon"
          class="size-9 shrink-0"
          disabled={recommendationDiscovery.loading}
          aria-label="Refresh recommendations"
          onclick={refreshRecommendations}
        >
          <RefreshCw class="size-4 {recommendationDiscovery.loading ? 'animate-spin' : ''}" />
        </Button>
      {/if}
    </div>

    {#if discoveryMode === 'airing'}
      <div class="col-span-full row-start-1 justify-self-center md:col-span-1 md:col-start-2">
      <SeasonNavigator
        season={selectedSeason}
        year={selectedYear}
        current={selectedIsCurrentSeason}
        {canMoveNext}
        nextTitle={canMoveNext ? 'Next season' : 'Discovery looks up to one season ahead'}
        ariaLabel="Discovery season"
        onPrevious={() => moveSeason(-1)}
        onNext={() => moveSeason(1)}
      />
      </div>
    {:else}
      <p class="col-start-2 row-start-1 hidden text-center text-xs font-medium text-(--text)/42 md:block">
        Based on your recent loves
      </p>
    {/if}

    <Tabs
      value={discoveryMode}
      onValueChange={selectDiscoveryMode}
      class="col-start-2 gap-0 justify-self-end md:col-start-3 md:row-start-1"
    >
      <TabsList aria-label="Discovery mode" class="gap-0.5 p-0.5">
        <TabsTrigger value="airing" class="px-3 py-1.5">Airing</TabsTrigger>
        <TabsTrigger value="recommendations" class="px-3 py-1.5">Recommendations</TabsTrigger>
      </TabsList>
    </Tabs>
  </ContextToolbar>

  <div class="relative mx-auto flex min-h-[calc(100%_-_4rem)] max-w-[100rem] flex-col px-3 py-2 sm:px-5 sm:py-7 lg:px-10 lg:py-8">
    {#if seasonCatalog.providerIndex?.cacheWarning}
      <CatalogNotice kind="warning" title="Saved archive" description={seasonCatalog.providerIndex.cacheWarning} class="mb-6" />
    {/if}
    {#if discoveryMode === 'airing'}
      <ScheduleWarning
        class="mb-6" title="Schedule times unavailable"
        error={seasonCatalog.scheduleError} onRetry={seasonCatalog.refreshSchedule}
      />
    {/if}

    {#if discoveryError}
      <section class="grid min-h-[60vh] place-items-center">
        <div class="w-full max-w-xl space-y-4">
          {#if discoveryMode === 'airing' && seasonCatalog.catalogError}
            <CatalogNotice
              kind="error"
              title="Season catalog unavailable"
              description={seasonCatalog.catalogError}
              actionLabel="Retry catalog"
              onAction={() => void seasonCatalog.refreshSeason()}
            />
          {:else if discoveryMode === 'recommendations' && recommendationDiscovery.error}
            <CatalogNotice
              kind="error"
              title="Recommendations unavailable"
              description={recommendationDiscovery.error}
              actionLabel="Try again"
              onAction={refreshRecommendations}
            />
          {/if}
          {#if seasonCatalog.providerError}
            <CatalogNotice
              kind="error"
              title="Archive unavailable"
              description={seasonCatalog.providerError}
              actionLabel="Retry archive"
              onAction={() => void seasonCatalog.refreshProvider()}
            />
          {/if}
        </div>
      </section>
    {:else if discoveryLoading}
      <CatalogLoading
        class="min-h-[60vh]"
        label={discoveryMode === 'airing'
          ? `Finding shows for ${seasonLabel(selectedSeason)} ${selectedYear}`
          : 'Finding recommendations you can watch'}
      />
    {:else if currentCandidate && !presentedDetailsReady && !visibleDetailsError}
      <CatalogLoading class="min-h-[60vh]" label="Loading the next show" />
    {:else if currentCandidate && !presentedDetailsReady && visibleDetailsError}
      <section class="grid min-h-[60vh] place-items-center">
        <CatalogNotice
          kind="error"
          centered
          title="Show details unavailable"
          description={visibleDetailsError}
          actionLabel="Try again"
          onAction={() => (detailsRetry += 1)}
        />
      </section>
    {:else if !currentCandidate}
      <section class="grid flex-1 place-items-center py-20 text-center">
        <div class="max-w-md">
          {#if discoveryMode === 'recommendations' && !recommendationRequestReady}
            <span class="mx-auto grid size-16 place-items-center rounded-full bg-pink-500/10 text-pink-500"><Heart class="size-8" /></span>
            <h2 class="mt-5 text-2xl font-semibold tracking-[-0.045em]">Love a show to get recommendations</h2>
            <p class="mt-2 text-sm leading-6 text-(--text)/45">Recommendations use canonical AniList IDs from up to ten of your most recently loved shows.</p>
            <Button class="mt-6 gap-2" onclick={() => selectDiscoveryMode('airing')}><Sparkles class="size-4" /> Browse airing shows</Button>
          {:else if eligibleCandidates.length}
            <span class="mx-auto grid size-16 place-items-center rounded-full bg-chart-2/12 text-chart-2"><CheckCircle2 class="size-8" /></span>
            <h2 class="mt-5 text-2xl font-semibold tracking-[-0.045em]">
              {discoveryMode === 'airing'
                ? `You checked every new show in ${seasonLabel(selectedSeason)} ${selectedYear}`
                : 'You checked every playable recommendation'}
            </h2>
            <p class="mt-2 text-sm leading-6 text-(--text)/45">
              {discoveryMode === 'airing'
                ? 'Your choices are saved in the library. You can revisit another season or review the shows you kept.'
                : 'Your choices are saved in the library. Refresh when you want a new snapshot based on your latest loves.'}
            </p>
            <div class="mt-6 flex flex-wrap justify-center gap-2">
              <Button class="gap-2" onclick={onOpenLibrary}><Check class="size-4" /> View checked shows</Button>
              {#if discoveryMode === 'recommendations'}
                <Button variant="ghost" class="gap-2" onclick={refreshRecommendations}><RefreshCw class="size-4" /> Refresh</Button>
              {/if}
            </div>
          {:else if discoveryMode === 'recommendations'}
            <span class="mx-auto grid size-16 place-items-center rounded-full bg-(--text)/6 text-(--text)/35"><Sparkles class="size-8" /></span>
            <h2 class="mt-5 text-2xl font-semibold tracking-[-0.045em]">No playable recommendations yet</h2>
            <p class="mt-2 text-sm leading-6 text-(--text)/45">
              {!archiveEnabled ? 'No recommendations were found for your current library.' : recommendationDiscovery.catalog?.results.length
                ? 'Recommendations were found, but none could be confidently matched to an archive. Only confirmed matches are shown for playback.'
                : 'No recommendations were found from this snapshot. Only titles with a confirmed archive match can appear here.'}
            </p>
            <Button variant="ghost" class="mt-6 gap-2" onclick={refreshRecommendations}><RefreshCw class="size-4" /> Refresh recommendations</Button>
          {:else}
            <span class="mx-auto grid size-16 place-items-center rounded-full bg-(--text)/6 text-(--text)/35"><Film class="size-8" /></span>
            <h2 class="mt-5 text-2xl font-semibold tracking-[-0.045em]">Nothing discoverable yet</h2>
            <p class="mt-2 text-sm leading-6 text-(--text)/45">No new series are available for {seasonLabel(selectedSeason)} {selectedYear}. Try a nearby season.</p>
          {/if}
        </div>
      </section>
    {:else if presentedDetailsReady && presentedCandidate && details}
      <article class="flex flex-1 flex-col py-3 lg:py-5" aria-busy={candidateTransitioning}>
        <div class="grid">
          {#key presentedCandidateKey}
            {@const series = { title: details.title, slug: details.slug || presentedCandidate.show.page, anilistId: presentedCandidate.anime.id, imageUrl: details.image_url }}
            {@const titleId = `discovery-title-${presentedCandidate.anime.id}`}
            <header
              class="col-start-1 row-start-1 flex items-start gap-4"
              aria-labelledby={titleId}
              in:receiveCandidate={{ key: 'candidate-header' }}
              out:sendCandidate={{ key: 'candidate-header' }}
            >
              <SeriesMenu {series} compact class="poster-art media-placeholder w-14 shrink-0 rounded-lg sm:w-16">
                {#if details.image_url}
                  <RevealImage src={posterUrl(details.image_url)} alt="" loading="eager" fetchpriority="high" reveal={mediaRevealReady} />
                {:else}
                  <span class="grid size-full place-items-center"><Film class="size-5 text-(--text)/20" /></span>
                {/if}
              </SeriesMenu>
              <div class="min-w-0 flex-1 pt-0.5">
                <div class="flex items-start gap-4">
                  <h2 id={titleId} class="min-w-0 flex-1 text-3xl font-semibold leading-[1.02] tracking-[-0.055em] lg:text-4xl">{decodeEntities(details.title)}</h2>
                  <label class="flex shrink-0 items-center gap-2.5 pt-1 text-sm font-medium text-(--text)/70">
                    <span class="hidden sm:inline">Autoplay</span>
                    <Switch
                      class="focus-visible:ring-2 focus-visible:ring-(--text)/24"
                      checked={autoplay}
                      aria-label="Autoplay trailers"
                      onCheckedChange={(checked) => (autoplay = checked)}
                    />
                  </label>
                </div>
                <div class="mt-3 flex flex-wrap gap-2" aria-label="Show tags and details">
                  <WatchingBadge {series} />
                  {#each details.genres?.slice(0, 4) ?? [] as genre (genre)}
                    <Badge class="bg-blue-500/12 text-blue-600 dark:text-blue-300">{genre}</Badge>
                  {/each}
                  {#if details.year}<Badge class="bg-(--text)/6 text-(--text)/58">{details.year}</Badge>{/if}
                  {#if details.format}<Badge class="bg-(--text)/6 text-(--text)/58">{metadataLabel(details.format)}</Badge>{/if}
                  {#if details.status}<Badge class="bg-(--text)/6 text-(--text)/58">{metadataLabel(details.status)}</Badge>{/if}
                  {#if !archiveEnabled}
                    <Badge class="bg-(--text)/6 text-(--text)/58">
                      {episodeSources || 'Catalog only'}
                    </Badge>
                  {/if}
                  <Badge class="bg-(--text)/6 text-(--text)/58"><Clock3 class="size-3" /> {candidateTiming(presentedCandidate)}</Badge>
                  {#if activeProvenance}
                    <Badge
                      class="bg-(--text)/6 text-(--text)/58"
                      title={[catalogSourceLabel(activeProvenance), activeCacheWarning].filter(Boolean).join(' · ')}
                    >
                      {catalogSourceLabel(activeProvenance)}
                    </Badge>
                    <CatalogStatusBadge provenance={activeProvenance} warning={activeCacheWarning} />
                  {/if}
                </div>
              </div>
            </header>
          {/key}
        </div>

        {#if candidateTransitioning}
          <span class="sr-only" role="status">Loading the next show</span>
        {/if}

        <DiscoveryTrailer
          {details} {presentedCandidateKey} {detailsReady} {mediaRevealReady}
          {autoplay} revision={trailerRevision} {onPlayTrailer}
        />

        {#if visibleDetailsError}
          <CatalogNotice
            kind="error"
            class="mt-6"
            title="The next show could not load"
            description={visibleDetailsError}
            actionLabel="Try again"
            onAction={() => (detailsRetry += 1)}
          />
        {:else}
          <DiscoveryReactions disabled={decisionPending || candidateTransitioning} {decide} />
        {/if}
      </article>
    {/if}
  </div>
</main>
