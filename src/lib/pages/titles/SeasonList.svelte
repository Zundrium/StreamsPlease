<script lang="ts">
  import { ArrowLeft } from '@lucide/svelte';
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import { preferredTitle, posterSources } from '$lib/catalog/presentation';
  import type { CatalogMedia } from '$lib/catalog/types';
  import { matchLibrarySeries } from '$lib/library/identity';
  import type { LibraryEntry } from '$lib/library/types';
  import { Button } from '$lib/ui/button';
  import ContextToolbar from '$lib/ui/layout/ContextToolbar.svelte';
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';

  let { title, items, libraryEntries, onOpen, onBack }: {
    title: string;
    items: CatalogMedia[];
    libraryEntries: LibraryEntry[];
    onOpen: (season: CatalogMedia) => void;
    onBack: () => void;
  } = $props();
</script>

<main class="section-page h-full min-h-0 w-full overflow-y-auto bg-(--bg) text-(--text)">
  <ContextToolbar class="justify-start">
    <Button data-mobile-back variant="ghost" size="sm" class="gap-2" onclick={onBack}>
      <ArrowLeft class="size-4" /> Back
    </Button>
    <h1 class="min-w-0 truncate text-sm font-semibold">{title}</h1>
  </ContextToolbar>
  <section class="poster-layout pb-24 pt-8" aria-labelledby="seasons-heading">
    <SectionHeader id="seasons-heading" title="Seasons" count="{items.length} seasons" />
    <div class="poster-grid mt-5 xl:grid-cols-6">
      {#each items as season (season.page)}
        {@const page = season.page ?? ''}
        <AnimePosterCard title={preferredTitle(season)} slug={page} score={season.averageScore}
          {...posterSources(season.coverImage?.extraLarge, season.coverImage?.large)}
          verdict={matchLibrarySeries(libraryEntries, undefined, page).entry?.discoveryVerdict}
          notice={season.episodes ? `${season.episodes} episodes` : 'Episodes TBA'}
          onOpen={() => onOpen(season)} />
      {/each}
    </div>
  </section>
</main>
