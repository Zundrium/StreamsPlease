<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Search, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { InputGroup, InputGroupAddon, InputGroupInput } from '$lib/components/ui/input-group';
  import ContextToolbar from '$lib/components/shared/ContextToolbar.svelte';
  import SectionHeader from '$lib/components/shared/SectionHeader.svelte';
  import ShowDetailsPage from '$lib/components/catalog/ShowDetailsPage.svelte';
  import CatalogLoading from '$lib/components/catalog/CatalogLoading.svelte';
  import CatalogNotice from '$lib/components/catalog/CatalogNotice.svelte';
  import SearchResultCard from '$lib/components/catalog/SearchResultCard.svelte';
  import AnimePosterCard from '$lib/components/catalog/AnimePosterCard.svelte';
  import CatalogStatusBadge from '$lib/components/catalog/CatalogStatusBadge.svelte';
  import {
    CONFIRMED_MATCH_CONFIDENCE, errorMessage, preferredTitle, posterUrl,
    matchSubsPleaseShow, saveProviderMapping, type ProviderMatch
  } from '$lib/catalog';
  import { createCatalogSearch } from '$lib/catalog/search.svelte';
  import { catalogSourceLabel, type CatalogSearchResponse } from '$lib/catalog/providers';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';
  import { TORRENT_PROVIDERS } from '$lib/settings';
  import { catalogPage, catalogPageId } from '$lib/torrent/providers';
  import { findLibraryEntryIndex } from '$lib/library';
  import type {
    AniListRelationNode, AniListSearchResult, SubsPleaseIndexResponse,
    NyaaRelease, SubsPleaseIndexShow, SubsPleaseScheduleShow, TorrentProviderId
  } from '$lib/types';

  let {
    loadSearch, loadIndex, loadNyaa, providers, loadShow, loadSeriesLinks, onPlay, onPlayTrailer, libraryEntries,
    onToggleLibrary, onSetDiscoveryVerdict, onToggleWatched, onMarkSeriesWatched, onShowLoaded,
    preferredQuality, openSlug = '', onOpenConsumed = () => undefined
  }: CatalogDetailsActions & {
    loadSearch: (query: string) => Promise<CatalogSearchResponse>;
    loadIndex: () => Promise<SubsPleaseIndexResponse>;
    loadNyaa: (query: string) => Promise<NyaaRelease[]>;
    providers: TorrentProviderId[];
  } = $props();

  const search = createCatalogSearch((query) => loadSearch(query), () => loadIndex(), (query) => loadNyaa(query));
  const providerNames = $derived(providers.map((id) => TORRENT_PROVIDERS[id].label).join(' and '));
  const checking = $derived(search.providerLoading || search.nyaaLoading);
  let query = $state('');
  let navigationError = $state('');
  let selectedShow = $state<SubsPleaseScheduleShow | null>(null);
  let detailHistory = $state<SubsPleaseScheduleShow[]>([]);
  let navigationGeneration = 0;
  let disposed = false;
  const selectedEntry = $derived(selectedShow ? savedEntry(selectedShow.anilist_id, selectedShow.page) : undefined);

  function savedEntry(anilistId?: number, slug?: string) {
    const entry = libraryEntries[findLibraryEntryIndex(libraryEntries, anilistId, slug)];
    return anilistId && entry?.anilistId && entry.anilistId !== anilistId ? undefined : entry;
  }

  onDestroy(() => {
    disposed = true;
    navigationGeneration += 1;
    search.dispose();
  });

  $effect(() => {
    const slug = openSlug;
    if (!slug) return;
    const id = catalogPageId(slug);
    if (id) {
      selectedShow = { page: slug, title: 'Series', anilist_id: id, image_url: '', time: '' };
      onOpenConsumed();
      return;
    }
    let cancelled = false;
    void loadIndex().then((index) => {
      if (cancelled) return;
      const provider = index.shows.find((show) => show.page === slug);
      if (!provider) throw new Error('This show is no longer in the SubsPlease archive.');
      openProvider(provider);
    }).catch((reason) => {
      if (!cancelled) navigationError = errorMessage(reason);
    }).finally(() => {
      if (!cancelled) onOpenConsumed();
    });
    return () => { cancelled = true; };
  });

  function scheduleShow(provider: SubsPleaseIndexShow, anime?: AniListSearchResult | AniListRelationNode): SubsPleaseScheduleShow {
    return {
      title: anime ? preferredTitle(anime) : provider.title,
      page: provider.page,
      image_url: posterUrl(anime?.coverImage?.extraLarge ?? anime?.coverImage?.large ?? ''),
      time: '',
      anilist_id: anime?.id
    };
  }

  function openProvider(provider: SubsPleaseIndexShow, anime?: AniListSearchResult): void {
    navigationGeneration += 1;
    navigationError = '';
    detailHistory = [];
    selectedShow = scheduleShow(provider, anime);
  }

  function openResult(anime: AniListSearchResult, match: ProviderMatch | undefined, nyaa: boolean): void {
    if (!match || (nyaa && match.confidence < CONFIRMED_MATCH_CONFIDENCE)) {
      openProvider({ title: preferredTitle(anime), page: catalogPage(anime.id) }, anime);
      return;
    }
    const confirmed = match.confidence >= CONFIRMED_MATCH_CONFIDENCE;
    if (confirmed) saveProviderMapping(anime.id, match.provider.page);
    openProvider(match.provider, confirmed ? anime : undefined);
  }

  async function openRelatedShow(media: AniListRelationNode): Promise<void> {
    const generation = ++navigationGeneration;
    const index = search.providerIndex ?? await loadIndex().catch(() => ({ shows: [] }));
    if (disposed || generation !== navigationGeneration) return;
    const match = matchSubsPleaseShow(media, index.shows);
    const provider = match && match.confidence >= CONFIRMED_MATCH_CONFIDENCE ? match.provider : undefined;
    if (provider) saveProviderMapping(media.id, provider.page);
    if (selectedShow) detailHistory = [...detailHistory, selectedShow];
    selectedShow = scheduleShow(provider ?? { title: preferredTitle(media), page: catalogPage(media.id) }, media);
  }

  function closeDetails(): void {
    navigationGeneration += 1;
    const previous = detailHistory.at(-1);
    detailHistory = previous ? detailHistory.slice(0, -1) : [];
    selectedShow = previous ?? null;
  }

  const idle = $derived(!search.query && !navigationError);
  let keepSearchFocus = false;

  function runSearch(): void {
    navigationError = '';
    keepSearchFocus = idle;
    void search.search(query);
  }

  function restoreSearchFocus(form: HTMLFormElement): void {
    if (!keepSearchFocus) return;
    keepSearchFocus = false;
    form.querySelector('input')?.focus();
  }
</script>

{#snippet searchForm(className: string)}
  <form class={className} {@attach restoreSearchFocus} onsubmit={(event) => {
    event.preventDefault();
    runSearch();
  }}>
    <InputGroup class="min-w-0 flex-1">
      <InputGroupAddon><Search class="size-4" /></InputGroupAddon>
      <InputGroupInput bind:value={query} placeholder="Search anime or archive titles" aria-label="Search anime" minlength={2} maxlength={160} />
      {#if query}
        <InputGroupAddon align="inline-end">
          <button type="button" aria-label="Clear search" class="grid size-6 place-items-center rounded-full focus-visible:outline-2" onclick={() => {
            query = '';
            navigationError = '';
            search.clear();
          }}><X class="size-3.5" /></button>
        </InputGroupAddon>
      {/if}
    </InputGroup>
    <Button type="submit" disabled={query.trim().length < 2}>Search</Button>
  </form>
{/snippet}

{#if selectedShow}
  <ShowDetailsPage
    show={selectedShow}
    {loadSeriesLinks} {libraryEntries}
    fallbackImageUrl={search.results.find((anime) => anime.id === selectedShow?.anilist_id)?.coverImage?.large}
    {loadShow} {onPlay} {onPlayTrailer}
    onBack={closeDetails}
    discoveryVerdict={selectedEntry?.discoveryVerdict}
    {onToggleLibrary} {onSetDiscoveryVerdict} {onToggleWatched} {onMarkSeriesWatched} {onShowLoaded}
    onOpenRelation={openRelatedShow}
    {preferredQuality}
    libraryEntry={selectedEntry?.following ? selectedEntry : undefined}
  />
{:else if idle}
  <main class="flex h-full min-h-0 w-full flex-col overflow-y-auto bg-(--bg) text-(--text)">
    <ContextToolbar>
      <h1 class="text-sm font-semibold">Series search</h1>
    </ContextToolbar>
    <div class="flex flex-1 flex-col items-center justify-center px-5 pb-24 sm:px-8">
      <div class="mb-8 max-w-md text-center">
        <span class="mx-auto grid size-16 place-items-center rounded-full bg-(--text)/6"><Search class="size-7 text-(--text)/45" /></span>
        <h2 class="mt-5 text-2xl font-semibold tracking-[-0.04em]">Find your next series</h2>
        <p class="mt-2 text-sm leading-6 text-(--text)/45">Search anime by title across all seasons. {providerNames ? `Check ${providerNames} for episodes.` : 'Turn on a torrent provider in settings to find episodes.'}</p>
      </div>
      {@render searchForm('flex w-full max-w-xl gap-2')}
    </div>
  </main>
{:else}
  <main class="section-page h-full min-h-0 w-full overflow-y-auto bg-(--bg) text-(--text)">
    <ContextToolbar class="flex h-auto min-h-16 flex-wrap justify-between gap-3 py-3">
      <h1 class="text-sm font-semibold">Series search</h1>
      {@render searchForm('flex w-full gap-2 sm:max-w-lg')}
    </ContextToolbar>

    <div class="poster-layout pb-24 pt-8">
      {#if navigationError}
        <CatalogNotice kind="error" title="Show unavailable" description={navigationError} class="mb-6" />
      {/if}
      {#if search.providerIndex?.cacheWarning}
        <CatalogNotice kind="warning" title="Saved archive" description={search.providerIndex.cacheWarning} class="mb-6" />
      {/if}
      {#if search.searchError}
        <CatalogNotice kind="warning" title="Catalog search unavailable" description={search.searchError}
          actionLabel="Retry search" onAction={() => void search.search(search.query)} class="mb-6" />
      {/if}
      {#if search.providerError}
        <CatalogNotice kind="warning" title="SubsPlease could not be checked" description={search.providerError}
          actionLabel="Retry search" onAction={() => void search.search(search.query)} class="mb-6" />
      {/if}
      {#if search.nyaaError}
        <CatalogNotice kind="warning" title="Nyaa.si could not be checked" description={search.nyaaError}
          actionLabel="Retry search" onAction={() => void search.search(search.query)} class="mb-6" />
      {/if}

      {#if search.provenance}
        <p class="mb-6 flex flex-wrap items-center gap-2 text-xs text-(--text)/45" role="status">
          <span>{search.results.length} {search.results.length === 1 ? 'result' : 'results'} · {catalogSourceLabel(search.provenance)}{checking ? ' · Checking availability…' : ''}</span>
          <CatalogStatusBadge provenance={search.provenance} warning={search.cacheWarning} />
        </p>
      {/if}
      {#if search.animeLoading}
        <CatalogLoading label="Searching catalogs" />
      {:else if search.verifiedResults.length}
        <SectionHeader id="search-results-heading" title="Search results" />
        <section class="poster-grid mt-5 xl:grid-cols-6" aria-label={`Search results for ${search.query}`}>
          {#each search.verifiedResults as result (result.anime.id)}
            {@const slug = result.match && result.match.confidence >= CONFIRMED_MATCH_CONFIDENCE
              ? result.match.provider.page : undefined}
            <SearchResultCard anime={result.anime} match={result.match}
              entry={savedEntry(result.anime.id, slug)}
              {providers} nyaa={result.nyaa} verified={!search.providerError && !search.nyaaError} {checking}
              onOpen={() => openResult(result.anime, result.match, result.nyaa)} />
          {/each}
        </section>
      {:else if search.query && checking && !search.archiveResults.length}
        <CatalogLoading label="Checking torrent providers" />
      {:else if search.query && search.archiveResults.length}
        <section aria-labelledby="archive-results-heading">
          <SectionHeader id="archive-results-heading" title="SubsPlease archive" count="{search.archiveResults.length} {search.archiveResults.length === 1 ? 'title' : 'titles'}" />
          <div class="poster-grid mt-5 xl:grid-cols-6">
            {#each search.archiveResults as provider (provider.page)}
              {@const saved = savedEntry(undefined, provider.page)}
              <AnimePosterCard subsplease title={provider.title} slug={provider.page} anilistId={saved?.anilistId} imageUrl={posterUrl(saved?.imageUrl ?? '')}
                verdict={saved?.discoveryVerdict} notice="Identity unverified" onOpen={() => openProvider(provider)} />
            {/each}
          </div>
        </section>
      {:else if search.query}
        <CatalogNotice centered title={search.searchError || search.providerError ? 'The search is incomplete' : 'No titles found'}
          description={search.searchError || search.providerError
            ? 'A catalog service is unavailable. Retry later or browse your library.'
            : 'Try another title, spelling, or romanized name.'} />
      {/if}
    </div>
  </main>
{/if}
