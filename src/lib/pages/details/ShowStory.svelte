<script lang="ts">
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';
  import { Badge } from '$lib/ui/badge';
  import { decodeEntities, metadataLabel } from '$lib/catalog/presentation';
  import type { AniListDate, ShowDetails } from '$lib/catalog/types';
  import type { LibraryEntry } from '$lib/library/types';

  let { details, libraryEntry }: {
    details: ShowDetails;
    libraryEntry?: LibraryEntry;
  } = $props();

  let prominentTags = $derived.by(() =>
    [...(details?.tags ?? [])]
      .filter((tag) => !tag.isGeneralSpoiler && !tag.isMediaSpoiler)
      .sort((left, right) => (right.rank ?? 0) - (left.rank ?? 0))
      .slice(0, 6)
  );
  let primaryStudios = $derived.by(() =>
    (details?.studios?.nodes ?? [])
      .filter((studio) => studio.isAnimationStudio !== false)
      .map((studio) => studio.name)
      .slice(0, 2)
  );

  function animeDate(value?: AniListDate): string {
    if (!value?.year) return '';
    if (!value.month) return String(value.year);
    const date = new Date(Date.UTC(value.year, value.month - 1, value.day ?? 1));
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      ...(value.day ? { day: 'numeric' as const } : {}),
      year: 'numeric',
      timeZone: 'UTC'
    }).format(date);
  }

  function originalRun(): string {
    const start = animeDate(details?.start_date);
    const end = animeDate(details?.end_date);
    if (!start) return end;
    return `${start} – ${end || (details?.status === 'RELEASING' ? 'present' : 'TBA')}`;
  }

  function seasonLabel(): string {
    if (!details?.season) return details?.year ? String(details.year) : '';
    return `${metadataLabel(details.season)}${details.year ? ` ${details.year}` : ''}`;
  }

  function countryLabel(value: string): string {
    try {
      return new Intl.DisplayNames(['en'], { type: 'region' }).of(value) ?? value;
    } catch {
      return value;
    }
  }

  function popularityLabel(value: number): string {
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
      value
    );
  }
</script>

<section class="grid gap-x-10 gap-y-6 pt-8 md:grid-cols-[minmax(0,1.8fr)_minmax(13rem,0.7fr)] lg:gap-x-16 lg:pt-10" aria-labelledby="story-title">
  <SectionHeader id="story-title" title="What is this show about?" class="col-span-full" />
  <div class="text-reveal">
    {#if details.synopsis}
      <p class="text-reveal max-w-3xl text-base leading-8 text-(--text)/62 lg:text-lg lg:leading-9">{decodeEntities(details.synopsis)}</p>
    {:else}
      <p class="text-base leading-8 text-(--text)/45">No description has been found for this show yet.</p>
    {/if}
    {#if prominentTags.length}
      <div class="mt-8" aria-label="Show themes">
        <p class="mb-3 text-[10px] font-medium uppercase tracking-[0.18em] text-(--text)/32">Themes</p>
        <div class="flex flex-wrap gap-2">
          {#each prominentTags as tag (tag.id)}
            <Badge class="bg-(--text)/6 text-(--text)/52">{tag.name}{#if tag.rank}<span class="text-(--text)/28">{tag.rank}%</span>{/if}</Badge>
          {/each}
        </div>
      </div>
    {/if}
  </div>
  <dl class="text-reveal grid content-start grid-cols-2 gap-x-5 gap-y-6 border-t border-(--text)/8 pt-7 text-sm md:grid-cols-1 md:border-l md:border-t-0 md:pl-8 md:pt-1">
    <div><dt class="text-(--text)/35">Available</dt><dd class="mt-1 font-medium">{Object.keys(details?.episode ?? {}).length}{details?.episode_count ? ` of ${details.episode_count}` : ''} episodes</dd></div>
    {#if libraryEntry}<div><dt class="text-(--text)/35">Watched</dt><dd class="mt-1 font-medium">{libraryEntry.watchedEpisodes.length} {libraryEntry.watchedEpisodes.length === 1 ? 'episode' : 'episodes'}</dd></div>{/if}
    {#if seasonLabel()}<div><dt class="text-(--text)/35">Season</dt><dd class="mt-1 font-medium">{seasonLabel()}</dd></div>{/if}
    {#if originalRun()}<div><dt class="text-(--text)/35">Original run</dt><dd class="mt-1 font-medium">{originalRun()}</dd></div>{/if}
    {#if details?.duration}<div><dt class="text-(--text)/35">Episode length</dt><dd class="mt-1 font-medium">About {details.duration} minutes</dd></div>{/if}
    {#if primaryStudios.length}<div><dt class="text-(--text)/35">Studio</dt><dd class="mt-1 font-medium">{primaryStudios.join(', ')}</dd></div>{/if}
    {#if details?.source}<div><dt class="text-(--text)/35">Source</dt><dd class="mt-1 font-medium">{metadataLabel(details.source)}</dd></div>{/if}
    {#if details?.country_of_origin}<div><dt class="text-(--text)/35">Origin</dt><dd class="mt-1 font-medium">{countryLabel(details.country_of_origin)}</dd></div>{/if}
    {#if details?.popularity}<div><dt class="text-(--text)/35">Popularity</dt><dd class="mt-1 font-medium">{popularityLabel(details.popularity)} AniList users</dd></div>{/if}
    {#if details?.metadata_source}<div><dt class="text-(--text)/35">Show data</dt><dd class="mt-1 font-medium">{details.metadata_source}</dd></div>{/if}
  </dl>
</section>
