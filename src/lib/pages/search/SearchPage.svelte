<script lang="ts">
  import ChoiceGroup from '$lib/ui/choice-group/ChoiceGroup.svelte';
  import SearchInput from '$lib/ui/input-group/SearchInput.svelte';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';
  import ShowDetailsPage from '$lib/pages/details/ShowDetailsPage.svelte';
  import CatalogLoading from '$lib/catalog/components/CatalogLoading.svelte';
  import SourceSetupNotice from '$lib/catalog/components/SourceSetupNotice.svelte';
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import SeasonList from '$lib/pages/titles/SeasonList.svelte';
  import SearchResultCard from '$lib/pages/search/SearchResultCard.svelte';
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import CatalogStatusBadge from '$lib/catalog/components/CatalogStatusBadge.svelte';
  import { onDestroy } from 'svelte';
  import { Search } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { CONFIRMED_MATCH_CONFIDENCE, saveProviderMapping, type ProviderMatch } from '$lib/catalog/matching';
  import { errorMessage } from '$lib/shared/errors';
  import { titlePage } from '$lib/catalog/normalize';
  import { preferredTitle, posterUrl } from '$lib/catalog/presentation';
  import { TitleSeasons } from '$lib/catalog/title-seasons.svelte';
  import { createCatalogSearch } from '$lib/catalog/search.svelte';
  import { catalogSourceLabel, type CatalogSearchResponse } from '$lib/catalog/providers';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import { catalogPageId, mediaAnilistId, mediaPage } from '$lib/torrent/providers';
  import type {
    AniListSearchResult,
    ArchiveIndex,
    ArchiveShow,
    ScheduleShow,
    TitleCategory
  } from '$lib/catalog/types';
  import type { ConfiguredProvider, ReleaseSource } from '$lib/torrent/types';
  import { matchLibrarySeries } from '$lib/library/identity';
  import { DetailNavigation } from '$lib/catalog/detail-navigation.svelte';

  let {
    loadSearch, loadSeasons, loadIndex, releaseSources, providers, openSlug = '', onOpenConsumed = () => undefined, ...actions
  }: CatalogDetailsActions & {
    loadSearch: (query: string, category: TitleCategory) => Promise<CatalogSearchResponse>;
    loadSeasons: (page: string) => Promise<AniListSearchResult[]>;
    loadIndex: (category: TitleCategory) => Promise<ArchiveIndex>;
    releaseSources: (category: TitleCategory) => ReleaseSource[];
    providers: ConfiguredProvider[];
  } = $props();

  const categories = [{ value: 'anime', label: 'Anime' }, { value: 'general', label: 'Series & Movies' }] as const;
  const search = createCatalogSearch(
    (query, category) => loadSearch(query, category), (category) => loadIndex(category),
    (category) => releaseSources(category)
  );
  const config = getProviderConfig();
  const general = $derived(search.category === 'general');
  const active = $derived(providers.filter(({ category }) => category === search.category));
  const providerNames = $derived(new Intl.ListFormat('en').format(active.map(({ label }) => label)));
  const checking = $derived(search.providerLoading || search.releasesLoading);
  let query = $state('');
  let navigationError = $state('');
  const navigation = new DetailNavigation({ index: async () => search.providerIndex ?? loadIndex('anime') });
  const selectedShow = $derived(navigation.show);
  const seasons = new TitleSeasons((page) => loadSeasons(page), (show) => navigation.open(show));

  onDestroy(() => {
    seasons.close();
    navigation.clear();
    search.dispose();
  });

  $effect(() => {
    const slug = openSlug;
    if (!slug) return;
    if (openKnownPage(slug)) return onOpenConsumed();
    let cancelled = false;
    void openArchived(slug, () => cancelled);
    return () => { cancelled = true; };
  });

  function openKnownPage(slug: string): boolean {
    const id = catalogPageId(slug);
    if (id) navigation.openById(slug, id);
    else if (titlePage(slug)) navigation.open({ page: slug, title: 'Title', image_url: '', time: '' });
    else return false;
    return true;
  }

  async function findArchived(slug: string) {
    for (const { value } of categories) {
      const { shows } = await loadIndex(value);
      const found = shows.find(({ page }) => page === slug);
      if (found) return found;
    }
  }

  async function openArchived(slug: string, cancelled: () => boolean) {
    try {
      const provider = await findArchived(slug);
      if (cancelled()) return;
      if (!provider) throw new Error('This show is no longer in the archive.');
      openProvider(provider);
    } catch (reason) {
      if (!cancelled()) navigationError = errorMessage(reason);
    } finally {
      if (!cancelled()) onOpenConsumed();
    }
  }

  function scheduleShow(provider: ArchiveShow, anime?: AniListSearchResult): ScheduleShow {
    return {
      title: anime ? preferredTitle(anime) : provider.title,
      page: provider.page,
      image_url: posterUrl(anime?.coverImage?.extraLarge ?? anime?.coverImage?.large ?? ''),
      time: '',
      anilist_id: anime && mediaAnilistId(anime),
      provider: provider.provider
    };
  }

  function openProvider(provider: ArchiveShow, anime?: AniListSearchResult): void {
    navigationError = '';
    navigation.open(scheduleShow(provider, anime));
  }

  function openTitle(media: AniListSearchResult): void {
    openProvider({ title: preferredTitle(media), page: mediaPage(media) }, media);
  }

  function chooseCategory(category: TitleCategory): void {
    seasons.close();
    navigationError = '';
    void search.choose(category);
  }

  function openResult(anime: AniListSearchResult, match: ProviderMatch | undefined, found: boolean): void {
    if (!match || (found && match.confidence < CONFIRMED_MATCH_CONFIDENCE)) {
      openTitle(anime);
      return;
    }
    const confirmed = match.confidence >= CONFIRMED_MATCH_CONFIDENCE;
    if (confirmed) saveProviderMapping(anime.id, match.provider);
    openProvider(match.provider, confirmed ? anime : undefined);
  }

  const idle = $derived(!search.query && !navigationError);
  let keepSearchFocus = false;

  function runSearch(): void {
    seasons.close();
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

{#snippet categoryChoice()}
  <ChoiceGroup compact label="Search category" options={categories} value={search.category} onSelect={chooseCategory} />
{/snippet}

{#snippet searchForm(className: string)}
  <form class={className} {@attach restoreSearchFocus} onsubmit={(event) => {
    event.preventDefault();
    runSearch();
  }}>
    <SearchInput
      class="min-w-0 flex-1"
      bind:value={query}
      placeholder={general ? 'Search series and movies' : 'Search anime or archive titles'}
      label={general ? 'Search series and movies' : 'Search anime'}
      minlength={2}
      maxlength={160}
      onClear={() => {
        navigationError = '';
        search.clear();
      }}
    />
    <Button type="submit" disabled={query.trim().length < 2}>Search</Button>
  </form>
{/snippet}

{#if selectedShow}
  <ShowDetailsPage
    {...actions}
    show={selectedShow}
    fallbackImageUrl={search.results.find((anime) => mediaPage(anime) === selectedShow?.page || (!anime.page && anime.id === selectedShow?.anilist_id))?.coverImage?.large}
    onBack={navigation.back}
    onOpenRelation={navigation.related}
  />
{:else if seasons.current}
  <SeasonList {...seasons.current} libraryEntries={actions.libraryEntries} onOpen={openTitle} onBack={seasons.close} />
{:else if idle}
  <main class="flex h-full min-h-0 w-full flex-col overflow-y-auto bg-(--bg) text-(--text)">
    <ContextToolbar>
      <h1 class="text-sm font-semibold">Series search</h1>
    </ContextToolbar>
    <div class="flex flex-1 flex-col items-center justify-center px-5 pb-10 sm:px-8">
      <div class="mb-8 max-w-md text-center">
        <span class="mx-auto grid size-16 place-items-center rounded-full bg-(--text)/6"><Search class="size-7 text-(--text)/45" /></span>
        <h2 class="mt-5 text-2xl font-semibold tracking-[-0.04em]">Find your next series</h2>
        <p class="mt-2 text-sm leading-6 text-(--text)/45">{general ? 'Search series and movies by title.' : 'Search anime by title across all seasons.'} {providerNames ? `Check ${providerNames} for episodes.` : ''}</p>
      </div>
      {@render searchForm('flex w-full max-w-xl gap-2')}
      {@render categoryChoice()}
      {#if actions.sourceSetup}<SourceSetupNotice setup={actions.sourceSetup} class="mt-8 w-full max-w-xl" />{/if}
    </div>
  </main>
{:else}
  <main class="section-page h-full min-h-0 w-full overflow-y-auto bg-(--bg) text-(--text)">
    <ContextToolbar class="flex h-auto min-h-16 flex-wrap justify-between gap-3 py-3">
      <h1 class="text-sm font-semibold">Series search</h1>
      {@render searchForm('flex w-full gap-2 sm:max-w-lg')}
    </ContextToolbar>

    <div class="poster-layout pb-24 pt-4">
      <div class="mb-6">{@render categoryChoice()}</div>
      {#if actions.sourceSetup}<SourceSetupNotice setup={actions.sourceSetup} class="mb-6" />{/if}
      {#if navigationError}
        <CatalogNotice kind="error" title="Show unavailable" description={navigationError} class="mb-6" />
      {/if}
      {#if seasons.error}
        <CatalogNotice kind="error" title="Series unavailable" description={seasons.error} class="mb-6" />
      {/if}
      {#if search.providerIndex?.cacheWarning}
        <CatalogNotice kind="warning" title="Archive may be incomplete" description={search.providerIndex.cacheWarning} class="mb-6" />
      {/if}
      {#if search.searchError}
        <CatalogNotice kind="warning" title="Catalog search unavailable" description={search.searchError}
          actionLabel="Retry search" onAction={() => void search.search(search.query)} class="mb-6" />
      {/if}
      {#if search.providerError}
        <CatalogNotice kind="warning" title="The archive could not be checked" description={search.providerError}
          actionLabel="Retry search" onAction={() => void search.search(search.query)} class="mb-6" />
      {/if}
      {#each search.releaseFailures as failure (failure.id)}
        <CatalogNotice kind="warning" title={`${failure.label} could not be checked`} description={failure.message}
          actionLabel="Retry search" onAction={() => void search.search(search.query)} class="mb-6" />
      {/each}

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
          {#each search.verifiedResults as result (mediaPage(result.anime))}
            {@const slug = result.match && result.match.confidence >= CONFIRMED_MATCH_CONFIDENCE
              ? result.match.provider.page : undefined}
            <SearchResultCard anime={result.anime} match={result.match}
              entry={matchLibrarySeries(actions.libraryEntries, mediaAnilistId(result.anime), result.anime.page ?? slug).entry}
              providers={active} releases={result.sources} verified={!search.providerError && !search.releaseFailures.length} {checking}
              onOpen={() => general ? seasons.open(result.anime) : openResult(result.anime, result.match, result.sources.length > 0)} />
          {/each}
        </section>
      {:else if search.query && checking && !search.archiveResults.length}
        <CatalogLoading label="Checking your sources" />
      {:else if search.query && search.archiveResults.length}
        <section aria-labelledby="archive-results-heading">
          <SectionHeader id="archive-results-heading" title="Archive" count="{search.archiveResults.length} {search.archiveResults.length === 1 ? 'title' : 'titles'}" />
          <div class="poster-grid mt-5 xl:grid-cols-6">
            {#each search.archiveResults as provider (provider.page)}
              {@const saved = matchLibrarySeries(actions.libraryEntries, undefined, provider.page).entry}
              <AnimePosterCard source={config.label(provider.provider)} title={provider.title} slug={provider.page} anilistId={saved?.anilistId} imageUrl={posterUrl(saved?.imageUrl ?? '')}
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
