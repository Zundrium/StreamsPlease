<script lang="ts">
  import SearchInput from '$lib/ui/input-group/SearchInput.svelte';
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import CatalogLoading from '$lib/catalog/components/CatalogLoading.svelte';
  import SourceSetupNotice from '$lib/catalog/components/SourceSetupNotice.svelte';
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import ScheduleWarning from '$lib/catalog/components/ScheduleWarning.svelte';
  import SeasonNavigator from '$lib/catalog/components/SeasonNavigator.svelte';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import KeptPage, { whileShown } from '$lib/ui/layout/KeptPage.svelte';
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';
  import ShowDetailsPage from '$lib/pages/details/ShowDetailsPage.svelte';
  import CatalogStatusBadge from '$lib/catalog/components/CatalogStatusBadge.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { ArrowLeft } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { airingNow } from '$lib/catalog/components/AiringBar.svelte';
  import { airingBadge, airingDateTimestamp } from '$lib/catalog/airing';
  import { currentSeason, preferredTitle, posterSources, posterUrl } from '$lib/catalog/presentation';
  import { normalizeCatalogTitle, saveProviderMapping } from '$lib/catalog/matching';
  import { createSeasonCatalog, type SeasonTitle } from '$lib/catalog/season.svelte';
  import { scheduledProvider as scheduledProviderIn } from '$lib/catalog/media';
  import { catalogPageId } from '$lib/torrent/providers';
  import { byRating, topRanked } from '$lib/catalog/ranking';
  import { hasSeriesPrequel } from '$lib/discovery/airing';
  import { matchLibrarySeries } from '$lib/library/identity';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import type { CatalogDetailsActions, SeasonSources } from '$lib/catalog/contracts';
  import type { ArchiveShow } from '$lib/catalog/types';
  import { localTimezone } from '$lib/shared/time';
  import { DetailNavigation } from '$lib/catalog/detail-navigation.svelte';

  const FIRST_ROW = 5;
  type CatalogMode = 'season' | 'archive';

  let {
    archiveEnabled, loadSeason, loadIndex, loadSchedule, openSlug = '', onOpenConsumed = () => undefined, ...actions
  }: CatalogDetailsActions & SeasonSources & { archiveEnabled: boolean } = $props();

  const libraryEntries = $derived(actions.libraryEntries);
  const config = getProviderConfig();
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
  const navigation = new DetailNavigation({
    index: async () => seasonCatalog.providerIndex ?? seasonCatalog.refreshProvider(),
    scheduled: scheduledProvider
  });
  const selectedShow = $derived(navigation.show);

  let selectedIsCurrentSeason = $derived(
    seasonCatalog.season === initialSeason.season && seasonCatalog.year === initialSeason.year
  );
  const listEntries = $derived.by(whileShown(() => !selectedShow, () => libraryEntries));
  const listTitles = $derived.by(whileShown(() => !selectedShow, () => seasonCatalog.seasonTitles));
  const now = $derived.by(whileShown(() => !selectedShow, airingNow));
  let availableShows = $derived(byRating(listTitles));
  let topShows = $derived(
    topRanked(listTitles.filter(({ anime }) => !hasSeriesPrequel(anime)))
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
  const selectedEntry = $derived(selectedShow && matchLibrarySeries(libraryEntries, selectedShow.anilist_id, selectedShow.page).entry);

  onMount(() => {
    void seasonCatalog.load();
    return () => seasonCatalog.dispose();
  });

  onDestroy(navigation.clear);

  $effect(() => {
    query;
    archiveLimit = 60;
  });

  $effect(() => {
    if (!openSlug || seasonCatalog.catalogLoading) return;
    const id = catalogPageId(openSlug);
    const item = seasonCatalog.seasonTitles.find(row => id ? row.anime.id === id : row.page === openSlug);
    if (item) openSeasonShow(item);
    else if (id) navigation.openById(openSlug, id);
    else if (seasonCatalog.providerIndex) openRequestedArchive(openSlug, seasonCatalog.providerIndex.shows);
    else return;
    onOpenConsumed();
  });

  function openRequestedArchive(slug: string, shows: ArchiveShow[]) {
    const provider = shows.find(show => show.page === slug);
    selectMode('archive');
    if (provider) openArchiveShow(provider);
    else requestedShowError = 'This show is no longer in the archive.';
  }

  function scheduledProvider(slug: string) {
    return scheduledProviderIn(slug, seasonCatalog.schedule);
  }

  function selectMode(nextMode: CatalogMode): void {
    mode = nextMode;
    query = '';
    requestedShowError = '';
  }

  function moveSeason(amount: number): void {
    navigation.clear();
    requestedShowError = '';
    seasonCatalog.moveSeason(amount);
  }

  function matchPoster(show: SeasonTitle) {
    const cover = show.anime.coverImage;
    return posterSources(cover?.extraLarge, cover?.large, show.match?.schedule?.image_url);
  }

  function archivePoster(show: ArchiveShow, savedImage?: string) {
    const cover = seasonCatalog.seasonMatches.find((item) => item.provider.page === show.page)?.anime.coverImage;
    return posterSources(cover?.extraLarge, cover?.large, savedImage, scheduledProvider(show.page)?.show.image_url);
  }

  function loadSeasonShow(slug: string, timezone: string, id?: number) {
    const catalog = seasonCatalog.catalog;
    const media = catalog?.shows.find((anime) => anime.id === id);
    return actions.loadShow(slug, timezone, id, true, media ? { media, source: catalog?.provenance?.label } : undefined);
  }

  function openSeasonShow(item: SeasonTitle): void {
    if (item.match) saveProviderMapping(item.anime.id, item.match.provider);
    requestedShowError = '';
    navigation.open({
      title: preferredTitle(item.anime),
      page: item.page,
      image_url: matchPoster(item).imageUrl,
      time: item.match?.schedule?.time ?? '',
      anilist_id: item.anime.id,
      provider: item.match?.provider.provider
    }, item.match?.day);
  }

  function openArchiveShow(provider: ArchiveShow): void {
    const scheduled = scheduledProvider(provider.page);
    requestedShowError = '';
    navigation.open({
      title: provider.title,
      page: provider.page,
      image_url: posterUrl(scheduled?.show.image_url ?? ''),
      time: scheduled?.show.time ?? '',
      provider: provider.provider
    }, scheduled?.day);
  }
</script>

{#snippet seasonCard(item: SeasonTitle, rank?: number)}
  {@const entry = matchLibrarySeries(listEntries, item.anime.id, item.page).entry}
  <AnimePosterCard
    title={preferredTitle(item.anime)}
    slug={item.page}
    anilistId={item.anime.id}
    {...matchPoster(item)}
    hoverDetails={mouseHover.current ? item.anime : undefined}
    verdict={entry?.discoveryVerdict}
    airing={airingBadge(item.anime.status, airingDateTimestamp(item.anime.endDate), now)}
    source={item.match && config.label(item.match.provider.provider)}
    {rank}
    eager={rank !== undefined && rank <= FIRST_ROW}
    score={item.anime.averageScore}
    onOpen={() => openSeasonShow(item)}
  />
{/snippet}

<KeptPage hidden={Boolean(selectedShow)}>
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

      <SearchInput
        class="col-span-full row-start-2 min-w-0 w-full justify-self-end md:col-span-1 md:col-start-3 md:row-start-1 md:max-w-72"
        bind:value={query}
        placeholder={mode === 'season' ? 'Search this season' : 'Search the archive'}
        label={mode === 'season' ? 'Search this season' : 'Search the archive'}
      />
    </ContextToolbar>

    <div class="poster-layout pb-24 pt-6">
      {#if seasonCatalog.providerIndex?.cacheWarning}
        <CatalogNotice kind="warning" title="Archive may be incomplete" description={seasonCatalog.providerIndex.cacheWarning} class="mb-5" />
      {/if}
      {#if mode === 'archive' && actions.sourceSetup}
        <SourceSetupNotice centered setup={actions.sourceSetup} />
      {:else if mode === 'archive'}
        <p class="text-xs text-(--text)/42">
          {#if seasonCatalog.providerLoading && !seasonCatalog.providerIndex}
            Loading the archive…
          {:else}
            {filteredArchiveShows.length} of {archiveShows.length} archive titles
          {/if}
        </p>

        <ScheduleWarning
          class="mt-5" error={seasonCatalog.scheduleError} onRetry={seasonCatalog.refreshSchedule}
        />

        {#if requestedShowError}
          <CatalogNotice
            kind="warning"
            class="mt-5"
            title="Archive title unavailable"
            description={requestedShowError}
          />
        {/if}

        {#if seasonCatalog.providerLoading && !seasonCatalog.providerIndex}
          <CatalogLoading label="Loading the archive" />
        {:else if seasonCatalog.providerError && !seasonCatalog.providerIndex}
          <CatalogNotice
            kind="error"
            class="mt-8"
            title="Archive unavailable"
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
            <SectionHeader id="archive-heading" title="Archive" class="mt-7" />
            <section
              class="poster-grid mt-5 xl:grid-cols-6"
              aria-labelledby="archive-heading"
            >
              {#each filteredArchiveShows.slice(0, archiveLimit) as provider (provider.page)}
                {@const entry = matchLibrarySeries(libraryEntries, undefined, provider.page).entry}
                <AnimePosterCard
                  title={provider.title}
                  slug={provider.page}
                  anilistId={entry?.anilistId}
                  {...archivePoster(provider, entry?.imageUrl)}
                  verdict={entry?.discoveryVerdict}
                  source={config.label(provider.provider)}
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
              title={query ? 'No archive titles match' : 'The archive is empty'}
              description={query
                ? 'Try another archive title.'
                : 'No titles are available from the archive.'}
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
              <span>Checking the archive…</span>
            {/if}
            <CatalogStatusBadge provenance={seasonCatalog.catalog?.provenance} warning={seasonCatalog.catalog?.cacheWarning} />
          {/if}
        </p>

        <ScheduleWarning
          class="mt-5" error={seasonCatalog.scheduleError} onRetry={seasonCatalog.refreshSchedule}
        />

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
              title="Archive unavailable"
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
              title="Archive availability could not be checked"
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
</KeptPage>

{#if selectedShow}
  <ShowDetailsPage
    {...actions}
    show={selectedShow}
    fallbackImageUrl={archivePoster(selectedShow, selectedEntry?.imageUrl).fallbackImageUrl}
    day={navigation.current?.day}
    loadShow={loadSeasonShow}
    onBack={navigation.back}
    onOpenRelation={navigation.related}
  />
{/if}
