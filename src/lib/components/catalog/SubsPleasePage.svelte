<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { ArrowLeft, Search, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput
  } from '$lib/components/ui/input-group';
  import AnimePosterCard from '$lib/components/catalog/AnimePosterCard.svelte';
  import { airingNow } from '$lib/components/catalog/AiringBar.svelte';
  import { airingBadge, airingDateTimestamp } from '$lib/catalog/airing';
  import CatalogLoading from '$lib/components/catalog/CatalogLoading.svelte';
  import CatalogNotice from '$lib/components/catalog/CatalogNotice.svelte';
  import SeasonNavigator from '$lib/components/catalog/SeasonNavigator.svelte';
  import ContextToolbar from '$lib/components/shared/ContextToolbar.svelte';
  import SectionHeader from '$lib/components/shared/SectionHeader.svelte';
  import ShowDetailsPage from '$lib/components/catalog/ShowDetailsPage.svelte';
  import {
    CONFIRMED_MATCH_CONFIDENCE,
    currentSeason,
    loadProviderMappings,
    matchSubsPleaseShow,
    normalizeCatalogTitle,
    preferredTitle,
    posterSources,
    posterUrl,
    saveProviderMapping
  } from '$lib/catalog';
  import {
    createSeasonCatalog,
    type SeasonTitle
  } from '$lib/catalog/season.svelte';
  import { scheduledProvider as scheduledProviderIn } from '$lib/catalog/media';
  import { catalogPage, catalogPageId } from '$lib/torrent/providers';
  import { byRating, topRanked } from '$lib/catalog/ranking';
  import { hasSeriesPrequel } from '$lib/discovery/airing';
  import { libraryEntryMatches } from '$lib/library';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';
  import CatalogStatusBadge from '$lib/components/catalog/CatalogStatusBadge.svelte';
  import {
    type AnimeSeason,
    type AniListRelationNode,
    type AniListSeasonResponse,
    type DayName,
    type SubsPleaseIndexResponse,
    type SubsPleaseIndexShow,
    type SubsPleaseScheduleResponse,
    type SubsPleaseScheduleShow
  } from '$lib/types';
  import { localTimezone } from '$lib/time';

  type CatalogMode = 'season' | 'archive';

  let {
    archiveEnabled,
    loadSeason,
    loadIndex,
    loadSchedule,
    loadShow,
    loadSeriesLinks,
    onPlay,
    onPlayTrailer,
    libraryEntries,
    onToggleLibrary,
    onSetDiscoveryVerdict,
    onToggleWatched,
    onMarkSeriesWatched,
    onShowLoaded,
    preferredQuality,
    openSlug = '',
    onOpenConsumed = () => undefined
  }: CatalogDetailsActions & {
    archiveEnabled: boolean;
    loadSeason: (season: AnimeSeason, year: number) => Promise<AniListSeasonResponse>;
    loadIndex: () => Promise<SubsPleaseIndexResponse>;
    loadSchedule: (timezone: string) => Promise<SubsPleaseScheduleResponse>;
  } = $props();

  const timezone = localTimezone();
  const mouseHover = new MediaQuery('(hover: hover) and (pointer: fine)');
  const initialSeason = currentSeason();
  const seasonCatalog = createSeasonCatalog({
    loadSeason: (season, year) => loadSeason(season, year),
    loadIndex: () => loadIndex(),
    loadSchedule: (requestedTimezone) => loadSchedule(requestedTimezone),
    timezone,
    initialSeason
  });

  let mode = $state<CatalogMode>('season');
  let query = $state('');
  let archiveLimit = $state(60);
  let requestedShowError = $state('');
  let selectedShow = $state<SubsPleaseScheduleShow | null>(null);
  let selectedDay = $state<DayName | undefined>(undefined);
  let detailHistory = $state<Array<{ show: SubsPleaseScheduleShow; day?: DayName }>>([]);
  let navigationGeneration = 0;
  let disposed = false;

  let selectedIsCurrentSeason = $derived(
    seasonCatalog.season === initialSeason.season && seasonCatalog.year === initialSeason.year
  );
  const now = $derived(airingNow());
  let availableShows = $derived(byRating(seasonCatalog.seasonTitles));
  let topShows = $derived(
    topRanked(seasonCatalog.seasonTitles.filter(({ anime }) => !hasSeriesPrequel(anime)))
  );
  let filteredShows = $derived.by(() => {
    const term = normalizeCatalogTitle(query);
    if (!term) return availableShows;
    return availableShows.filter(({ anime, match }) =>
      [
        match?.provider.title,
        anime.title.userPreferred,
        anime.title.english,
        anime.title.romaji,
        anime.title.native,
        ...(anime.synonyms ?? [])
      ].some((title) => title && normalizeCatalogTitle(title).includes(term))
    );
  });
  let showTopShows = $derived(topShows.length > 0 && !query);
  let seasonListShows = $derived.by(() => {
    if (!showTopShows) return filteredShows;
    const topIds = new Set(topShows.map(({ anime }) => anime.id));
    return filteredShows.filter(({ anime }) => !topIds.has(anime.id));
  });
  let archiveShows = $derived.by(() =>
    [...(seasonCatalog.providerIndex?.shows ?? [])].sort((left, right) =>
      left.title.localeCompare(right.title)
    )
  );
  let filteredArchiveShows = $derived.by(() => {
    const term = normalizeCatalogTitle(query);
    if (!term) return archiveShows;
    return archiveShows.filter((show) => normalizeCatalogTitle(show.title).includes(term));
  });
  let selectedLibraryEntry = $derived(
    selectedShow
      ? libraryEntries.find(
          (entry) =>
            entry.following &&
            libraryEntryMatches(entry, selectedShow?.anilist_id, selectedShow?.page)
        )
      : undefined
  );
  let selectedDiscoveryVerdict = $derived(
    selectedShow
      ? libraryEntries.find((entry) =>
          libraryEntryMatches(entry, selectedShow?.anilist_id, selectedShow?.page)
        )?.discoveryVerdict
      : undefined
  );

  onMount(() => {
    void seasonCatalog.load();
    return () => seasonCatalog.dispose();
  });

  onDestroy(() => {
    disposed = true;
    navigationGeneration += 1;
  });

  $effect(() => {
    query;
    archiveLimit = 60;
  });

  $effect(() => {
    const slug = openSlug;
    if (!slug) return;
    const id = catalogPageId(slug);
    if (seasonCatalog.catalogLoading) return;
    const item = seasonCatalog.seasonTitles.find((row) => id ? row.anime.id === id : row.page === slug);
    if (item || id) {
      if (item) openSeasonShow(item);
      else selectedShow = { page: slug, title: 'Series', anilist_id: id, image_url: '', time: '' };
      onOpenConsumed();
      return;
    }
    const index = seasonCatalog.providerIndex;
    if (!index) return;

    const provider = index.shows.find((show) => show.page === slug);
    mode = 'archive';
    query = '';
    if (provider) {
      openArchiveShow(provider);
    } else {
      requestedShowError = 'This show is no longer in the SubsPlease archive.';
    }
    onOpenConsumed();
  });

  function scheduledProvider(slug: string) {
    return scheduledProviderIn(slug, seasonCatalog.schedule);
  }

  function selectMode(nextMode: CatalogMode): void {
    mode = nextMode;
    query = '';
    requestedShowError = '';
  }

  function moveSeason(amount: number): void {
    navigationGeneration += 1;
    selectedShow = null;
    selectedDay = undefined;
    detailHistory = [];
    requestedShowError = '';
    seasonCatalog.moveSeason(amount);
  }

  function matchPoster(show: SeasonTitle) {
    const cover = show.anime.coverImage;
    return posterSources(cover?.extraLarge, cover?.large, show.match?.schedule?.image_url);
  }

  function archivePoster(show: SubsPleaseIndexShow, savedImage?: string) {
    const cover = seasonCatalog.seasonMatches.find((item) => item.provider.page === show.page)?.anime.coverImage;
    return posterSources(cover?.extraLarge, cover?.large, savedImage, scheduledProvider(show.page)?.show.image_url);
  }

  function loadSeasonShow(slug: string, timezone: string, id?: number) {
    const catalog = seasonCatalog.catalog;
    const media = catalog?.shows.find((anime) => anime.id === id);
    return loadShow(slug, timezone, id, true, media ? { media, source: catalog?.provenance?.label } : undefined);
  }

  function openSeasonShow(item: SeasonTitle): void {
    navigationGeneration += 1;
    if (item.match) saveProviderMapping(item.anime.id, item.page);
    requestedShowError = '';
    detailHistory = [];
    selectedDay = item.match?.day;
    selectedShow = {
      title: preferredTitle(item.anime),
      page: item.page,
      image_url: matchPoster(item).imageUrl,
      time: item.match?.schedule?.time ?? '',
      anilist_id: item.anime.id,
      subsplease_id: item.match?.schedule?.subsplease_id
    };
  }

  function openArchiveShow(provider: SubsPleaseIndexShow): void {
    navigationGeneration += 1;
    const scheduled = scheduledProvider(provider.page);
    requestedShowError = '';
    detailHistory = [];
    selectedDay = scheduled?.day;
    selectedShow = {
      title: provider.title,
      page: provider.page,
      image_url: posterUrl(scheduled?.show.image_url ?? ''),
      time: scheduled?.show.time ?? '',
      subsplease_id: scheduled?.show.subsplease_id
    };
  }

  async function openRelatedShow(media: AniListRelationNode): Promise<void> {
    const generation = ++navigationGeneration;
    const providers = seasonCatalog.providerIndex ?? await seasonCatalog.refreshProvider();
    if (disposed || generation !== navigationGeneration) return;
    const match = matchSubsPleaseShow(media, providers?.shows ?? [], loadProviderMappings());
    const page = match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE ? match.provider.page : undefined;
    if (page) saveProviderMapping(media.id, page);
    const scheduled = page ? scheduledProvider(page) : undefined;
    const nextShow: SubsPleaseScheduleShow = {
      title: preferredTitle(media),
      page: page ?? catalogPage(media.id),
      image_url: media.coverImage?.extraLarge ?? media.coverImage?.large ?? '',
      time: scheduled?.show.time ?? '',
      anilist_id: media.id,
      subsplease_id: scheduled?.show.subsplease_id
    };
    if (selectedShow) {
      detailHistory = [...detailHistory, { show: selectedShow, day: selectedDay }];
    }
    selectedDay = scheduled?.day;
    selectedShow = nextShow;
  }

  function closeDetails(): void {
    navigationGeneration += 1;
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
</script>

{#snippet seasonCard(item: SeasonTitle, rank?: number)}
  {@const entry = libraryEntries.find((candidate) =>
    libraryEntryMatches(candidate, item.anime.id, item.page)
  )}
  <AnimePosterCard
    title={preferredTitle(item.anime)}
    slug={item.page}
    anilistId={item.anime.id}
    {...matchPoster(item)}
    hoverDetails={mouseHover.current ? item.anime : undefined}
    verdict={entry?.discoveryVerdict}
    airing={airingBadge(item.anime.status, airingDateTimestamp(item.anime.endDate), now)}
    subsplease={Boolean(item.match)}
    {rank}
    score={item.anime.averageScore}
    onOpen={() => openSeasonShow(item)}
  />
{/snippet}

{#if selectedShow}
  <ShowDetailsPage
    show={selectedShow}
    {loadSeriesLinks}
    {libraryEntries}
    fallbackImageUrl={archivePoster(selectedShow, selectedLibraryEntry?.imageUrl).fallbackImageUrl}
    day={selectedDay}
    loadShow={loadSeasonShow}
    {onPlay}
    {onPlayTrailer}
    onBack={closeDetails}
    discoveryVerdict={selectedDiscoveryVerdict}
    {onToggleLibrary}
    {onSetDiscoveryVerdict}
    {onToggleWatched}
    {onMarkSeriesWatched}
    {onShowLoaded}
    onOpenRelation={openRelatedShow}
    {preferredQuality}
    libraryEntry={selectedLibraryEntry}
  />
{:else}
  <main class="section-page h-full min-h-0 w-full overflow-y-auto bg-(--bg) text-(--text)">
    <ContextToolbar class="grid h-auto min-h-16 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 px-3 py-2 sm:gap-x-4 sm:px-5 lg:px-10">
      <div class="col-start-1 row-start-1 flex items-center justify-self-start">
        {#if mode === 'archive'}
          <Button
            variant="ghost"
            size="sm"
            class="px-2 text-xs sm:px-3 sm:text-sm"
            onclick={() => selectMode('season')}
          >
            <ArrowLeft class="size-4 sm:hidden" />
            <span class="max-sm:sr-only">Back to season</span>
          </Button>
        {/if}
      </div>

      <div class="col-start-2 row-start-1 justify-self-center">
        {#if mode === 'season'}
          <SeasonNavigator
            season={seasonCatalog.season}
            year={seasonCatalog.year}
            current={selectedIsCurrentSeason}
            ariaLabel="AniList season"
            onPrevious={() => moveSeason(-1)}
            onNext={() => moveSeason(1)}
          />
        {:else}
          <h1 class="rounded-full px-3 py-2.5 text-center text-sm font-semibold text-(--text)/75 sm:px-5">
            Full archive
          </h1>
        {/if}
      </div>

      <InputGroup class="col-span-full row-start-2 min-w-0 w-full justify-self-end md:col-span-1 md:col-start-3 md:row-start-1 md:max-w-72">
        <InputGroupAddon><Search class="size-4" /></InputGroupAddon>
        <InputGroupInput
          bind:value={query}
          placeholder={mode === 'season' ? 'Search this season' : 'Search the archive'}
          aria-label={mode === 'season' ? 'Search this season' : 'Search the SubsPlease archive'}
        />
        {#if query}
          <InputGroupAddon align="inline-end">
            <button
              type="button"
              aria-label="Clear search"
              class="grid size-6 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
              onclick={() => (query = '')}
            >
              <X class="size-3.5" />
            </button>
          </InputGroupAddon>
        {/if}
      </InputGroup>
    </ContextToolbar>

    <div class="poster-layout pb-24 pt-6">
      {#if seasonCatalog.providerIndex?.cacheWarning}
        <CatalogNotice kind="warning" title="Saved archive" description={seasonCatalog.providerIndex.cacheWarning} class="mb-5" />
      {/if}
      {#if mode === 'archive'}
        <p class="text-xs text-(--text)/42">
          {#if seasonCatalog.providerLoading && !seasonCatalog.providerIndex}
            Loading the SubsPlease archive…
          {:else}
            {filteredArchiveShows.length} of {archiveShows.length} archive titles
          {/if}
        </p>

        {#if seasonCatalog.scheduleError}
          <CatalogNotice
            kind="warning"
            class="mt-5"
            title="Weekly schedule unavailable"
            description={seasonCatalog.scheduleError}
            actionLabel="Retry schedule"
            onAction={() => void seasonCatalog.refreshSchedule()}
          />
        {/if}

        {#if requestedShowError}
          <CatalogNotice
            kind="warning"
            class="mt-5"
            title="Archive title unavailable"
            description={requestedShowError}
          />
        {/if}

        {#if seasonCatalog.providerLoading && !seasonCatalog.providerIndex}
          <CatalogLoading label="Loading the SubsPlease archive" />
        {:else if seasonCatalog.providerError && !seasonCatalog.providerIndex}
          <CatalogNotice
            kind="error"
            class="mt-8"
            title="SubsPlease archive unavailable"
            description={seasonCatalog.providerError}
            actionLabel="Retry archive"
            onAction={() => void seasonCatalog.refreshProvider()}
          />
        {:else}
          {#if seasonCatalog.providerError}
            <CatalogNotice
              kind="warning"
              class="mt-5"
              title="The archive could not be refreshed"
              description={seasonCatalog.providerError}
              actionLabel="Retry archive"
              onAction={() => void seasonCatalog.refreshProvider()}
            />
          {/if}

          {#if filteredArchiveShows.length}
            <SectionHeader id="archive-heading" title="SubsPlease archive" class="mt-7" />
            <section
              class="poster-grid mt-5 xl:grid-cols-6"
              aria-labelledby="archive-heading"
            >
              {#each filteredArchiveShows.slice(0, archiveLimit) as provider (provider.page)}
                {@const entry = libraryEntries.find((candidate) =>
                  libraryEntryMatches(candidate, undefined, provider.page)
                )}
                <AnimePosterCard
                  title={provider.title}
                  slug={provider.page}
                  anilistId={entry?.anilistId}
                  {...archivePoster(provider, entry?.imageUrl)}
                  verdict={entry?.discoveryVerdict}
                  subsplease
                  airing={airingBadge(entry?.status, entry?.finishedAt, now)}
                  score={entry?.averageScore}
                  onOpen={() => openArchiveShow(provider)}
                />
              {/each}
            </section>
            {#if archiveLimit < filteredArchiveShows.length}
              <div class="mt-8 flex justify-center">
                <Button variant="ghost" onclick={() => (archiveLimit += 60)}>Show more archive titles</Button>
              </div>
            {/if}
          {:else}
            <CatalogNotice
              centered
              title={query ? 'No archive titles match' : 'The SubsPlease archive is empty'}
              description={query
                ? 'Try another archive title.'
                : 'No titles are available from the SubsPlease index.'}
            />
          {/if}
        {/if}
      {:else}
        <p class="flex flex-wrap items-center gap-2 text-xs text-(--text)/42" role="status">
          {#if seasonCatalog.catalogLoading}
            Loading season catalog…
          {:else if seasonCatalog.catalog}
            <span>{filteredShows.length} {filteredShows.length === 1 ? 'title' : 'titles'} · {seasonCatalog.catalog.provenance?.label ?? 'AniList'}</span>
            {#if archiveEnabled && seasonCatalog.providerLoading}
              <span>Checking SubsPlease…</span>
            {/if}
            <CatalogStatusBadge provenance={seasonCatalog.catalog?.provenance} warning={seasonCatalog.catalog?.cacheWarning} />
          {/if}
        </p>

        {#if seasonCatalog.scheduleError}
          <CatalogNotice
            kind="warning"
            class="mt-5"
            title="Weekly schedule unavailable"
            description={seasonCatalog.scheduleError}
            actionLabel="Retry schedule"
            onAction={() => void seasonCatalog.refreshSchedule()}
          />
        {/if}

        {#if seasonCatalog.catalogError}
          <CatalogNotice
            kind="error"
            class="mt-8"
            title="Season catalog unavailable"
            description={seasonCatalog.catalogError}
            actionLabel="Retry catalog"
            secondaryActionLabel={archiveEnabled ? 'Browse the archive' : ''}
            onAction={() => void seasonCatalog.refreshSeason()}
            onSecondaryAction={() => selectMode('archive')}
          />
          {#if seasonCatalog.providerError}
            <CatalogNotice
              kind={seasonCatalog.providerIndex ? 'warning' : 'error'}
              class="mt-4"
              title="SubsPlease archive unavailable"
              description={seasonCatalog.providerError}
              actionLabel="Retry archive"
              onAction={() => void seasonCatalog.refreshProvider()}
            />
          {/if}
        {:else if seasonCatalog.catalogLoading}
          <CatalogLoading label="Loading season catalog" />
        {:else}
          {#if seasonCatalog.providerError}
            <CatalogNotice
              kind="warning"
              class="mt-5"
              title="SubsPlease availability could not be checked"
              description={seasonCatalog.providerError}
              actionLabel="Retry archive"
              onAction={() => void seasonCatalog.refreshProvider()}
            />
          {/if}

          {#if showTopShows}
            <section class="mt-7" aria-labelledby="season-top-heading">
              <SectionHeader id="season-top-heading" title="Top {topShows.length} this season" />
              <ol class="poster-grid mt-5" aria-label="Top shows excluding sequels">
                {#each topShows as item, index (item.anime.id)}
                  <li class="grid min-w-0 grid-cols-1">
                    {@render seasonCard(item, index + 1)}
                  </li>
                {/each}
              </ol>
            </section>
          {/if}

          {#if seasonListShows.length}
            <SectionHeader
              id="season-list-heading"
              title={query ? 'Season search results' : 'All season titles'}
              class={showTopShows ? 'mt-10' : 'mt-7'}
            />
            <section class="poster-grid mt-5 xl:grid-cols-6" aria-labelledby="season-list-heading">
              {#each seasonListShows as item (item.anime.id)}
                {@render seasonCard(item)}
              {/each}
            </section>
          {:else if !showTopShows}
            <CatalogNotice
              centered
              title={query ? 'No season titles match' : 'No titles this season'}
              description={query
                ? 'Try another title or spelling.'
                : 'Choose another season to browse more series.'}
            />
          {/if}
        {/if}
      {/if}
    </div>
  </main>
{/if}
