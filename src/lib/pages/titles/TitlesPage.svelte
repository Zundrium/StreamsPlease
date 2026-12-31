<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import CatalogLoading from '$lib/catalog/components/CatalogLoading.svelte';
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';
  import { DetailNavigation } from '$lib/catalog/detail-navigation.svelte';
  import { preferredTitle, posterSources } from '$lib/catalog/presentation';
  import { TitleSeasons, titleShow } from '$lib/catalog/title-seasons.svelte';
  import { PopularTitles, type LoadPopular } from '$lib/catalog/titles.svelte';
  import type { CatalogMedia } from '$lib/catalog/types';
  import { matchLibrarySeries } from '$lib/library/identity';
  import ShowDetailsPage from '$lib/pages/details/ShowDetailsPage.svelte';
  import SeasonList from '$lib/pages/titles/SeasonList.svelte';
  import { Button } from '$lib/ui/button';
  import ChoiceGroup from '$lib/ui/choice-group/ChoiceGroup.svelte';
  import SearchInput from '$lib/ui/input-group/SearchInput.svelte';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import KeptPage from '$lib/ui/layout/KeptPage.svelte';
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';
  import { Select, SelectContent, SelectItem, SelectTrigger } from '$lib/ui/select';

  const TOP = 10;
  const FIRST_ROW = 5;
  const ALL = 'all';
  const kinds = [{ value: 'movies', label: 'Movies' }, { value: 'series', label: 'Series' }] as const;

  let { loadPopular, loadSeasons, openSlug = '', onOpenConsumed = () => undefined, ...actions }: CatalogDetailsActions & {
    loadPopular: LoadPopular;
    loadSeasons: (page: string) => Promise<CatalogMedia[]>;
  } = $props();

  const mouseHover = new MediaQuery('(hover: hover) and (pointer: fine)');
  const titles = new PopularTitles((filter, skip) => loadPopular(filter, skip));
  const navigation = new DetailNavigation({ index: async () => undefined });
  const seasons = new TitleSeasons((page) => loadSeasons(page), (show) => navigation.open(show));
  const selectedShow = $derived(navigation.show);
  const name = $derived(titles.series ? 'series' : 'movies');
  const ranked = $derived(titles.query ? [] : titles.items.slice(0, TOP));
  const others = $derived(titles.query ? titles.filtered : titles.items.slice(TOP));

  onMount(() => void titles.reload());

  onDestroy(() => {
    titles.dispose();
    seasons.close();
    navigation.clear();
  });

  $effect(() => {
    if (!openSlug) return;
    navigation.open({ page: openSlug, title: 'Title', image_url: '', time: '' });
    onOpenConsumed();
  });
</script>

{#snippet card(media: CatalogMedia, rank?: number)}
  {@const page = media.page ?? ''}
  <AnimePosterCard title={preferredTitle(media)} slug={page} score={media.averageScore} {rank}
    {...posterSources(media.coverImage?.extraLarge, media.coverImage?.large)}
    hoverDetails={mouseHover.current ? media : undefined}
    eager={rank !== undefined && rank <= FIRST_ROW}
    verdict={matchLibrarySeries(actions.libraryEntries, undefined, page).entry?.discoveryVerdict}
    notice={seasons.opening === page ? 'Loading seasons…' : ''}
    onOpen={() => seasons.open(media)} />
{/snippet}

<KeptPage hidden={Boolean(selectedShow || seasons.current)}>
  <main class="section-page h-full min-h-0 w-full overflow-y-auto bg-(--bg) text-(--text)">
    <ContextToolbar class="grid h-auto min-h-16 grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 py-2 sm:gap-x-4 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:px-10">
      <Select type="single" value={titles.genre || ALL} onValueChange={(value) => titles.chooseGenre(value === ALL ? '' : value)}>
        <SelectTrigger class="min-w-0 max-w-44" aria-label={`Genre: ${titles.genre || 'All genres'}`}>{titles.genre || 'All genres'}</SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All genres</SelectItem>
          {#each titles.genres as genre (genre)}<SelectItem value={genre}>{genre}</SelectItem>{/each}
        </SelectContent>
      </Select>
      <div class="[&>*]:mt-0">
        <ChoiceGroup compact label="Title type" options={kinds} value={titles.series ? 'series' : 'movies'}
          onSelect={(kind) => titles.chooseSeries(kind === 'series')} />
      </div>
      <SearchInput class="col-span-full min-w-0 w-full justify-self-end md:col-span-1 md:max-w-72"
        bind:value={titles.query} placeholder="Filter this list" label="Filter this list" />
    </ContextToolbar>

    <div class="poster-layout pb-24 pt-6">
      <p class="text-xs text-(--text)/42" role="status">
        {titles.loading ? `Loading popular ${name}…` : `${titles.filtered.length} ${name} · Cinemeta`}
      </p>
      {#if seasons.error}
        <CatalogNotice kind="error" title="Series unavailable" description={seasons.error} class="mt-5" />
      {/if}
      {#if ranked.length}
        <section class="mt-7" aria-labelledby="titles-top-heading">
          <SectionHeader id="titles-top-heading" title="Top {ranked.length} popular {name}" />
          <ol class="poster-grid mt-5" aria-label={`Most popular ${name}`}>
            {#each ranked as media, index (media.page)}
              <li class="grid min-w-0 grid-cols-1">{@render card(media, index + 1)}</li>
            {/each}
          </ol>
        </section>
      {/if}
      {#if others.length}
        <SectionHeader id="titles-list-heading" title={titles.query ? 'Matching titles' : `More popular ${name}`} class="mt-10" />
        <section class="poster-grid mt-5 xl:grid-cols-6" aria-labelledby="titles-list-heading">
          {#each others as media (media.page)}{@render card(media)}{/each}
        </section>
      {/if}
      {#if titles.loading}
        <CatalogLoading label={`Loading popular ${name}`} />
      {:else if titles.error}
        <CatalogNotice kind="error" title="Popular titles unavailable" description={titles.error} class="mt-8"
          actionLabel="Retry" onAction={() => void titles.load()} />
      {:else if !titles.filtered.length}
        <CatalogNotice centered title="No titles match"
          description={titles.query ? 'Load more titles, or use Search to find any title.' : 'Choose another genre.'} />
      {/if}
      {#if titles.more && !titles.loading && !titles.error}
        <div class="mt-8 flex justify-center">
          <Button variant="ghost" onclick={() => void titles.load()}>Load more titles</Button>
        </div>
      {/if}
    </div>
  </main>
</KeptPage>

{#if selectedShow}
  <ShowDetailsPage {...actions} show={selectedShow} onBack={navigation.back} onOpenRelation={navigation.related} />
{:else if seasons.current}
  <SeasonList {...seasons.current} libraryEntries={actions.libraryEntries} onBack={seasons.close}
    onOpen={(season) => navigation.open(titleShow(season))} />
{/if}
