<script lang="ts">
  import AnimePosterCard from '$lib/catalog/components/AnimePosterCard.svelte';
  import { airingNow } from '$lib/catalog/components/AiringBar.svelte';
  import { airingBadge, airingDateTimestamp } from '$lib/catalog/airing';
  import { CONFIRMED_MATCH_CONFIDENCE, type ProviderMatch } from '$lib/catalog/matching';
  import { preferredTitle, posterSources } from '$lib/catalog/presentation';
  import { mediaAnilistId, mediaPage } from '$lib/torrent/providers';
  import { supports } from '$lib/torrent/page-owner';
  import type { AniListSearchResult } from '$lib/catalog/types';
  import type { LibraryEntry } from '$lib/library/types';
  import type { ConfiguredProvider, TorrentProviderId } from '$lib/torrent/types';

  let { anime, match, entry, providers, releases, verified, checking, onOpen }: {
    anime: AniListSearchResult;
    match?: ProviderMatch;
    entry?: LibraryEntry;
    providers: ConfiguredProvider[];
    releases: TorrentProviderId[];
    verified: boolean;
    checking: boolean;
    onOpen: () => void;
  } = $props();
  const confirmed = $derived((match?.confidence ?? 0) >= CONFIRMED_MATCH_CONFIDENCE);
  const archive = $derived(confirmed ? providers.find(({ id }) => id === match?.provider.provider)?.label : undefined);
  const found = $derived(providers.filter(({ id }) => releases.includes(id)).map(({ label }) => label));
  const searchable = $derived(providers.some((provider) => supports(provider, 'search')));
  const availability = $derived(archive || found.length
    ? found.join(' · ')
    : !providers.length ? 'Catalog only'
    : checking ? 'Checking availability…' : match ? 'Possible match · review details'
    : !verified ? 'Availability unknown' : searchable ? 'Check series details' : 'Not found in the archive');
  const title = $derived(preferredTitle(anime));
</script>

<AnimePosterCard
  {title}
  verdict={entry?.discoveryVerdict}
  slug={confirmed && match ? match.provider.page : mediaPage(anime)}
  anilistId={mediaAnilistId(anime)}
  {...posterSources(anime.coverImage?.extraLarge, anime.coverImage?.large)}
  score={anime.averageScore}
  airing={airingBadge(anime.status, airingDateTimestamp(anime.endDate), airingNow())}
  source={archive}
  notice={availability}
  onOpen={confirmed || found.length || !checking ? onOpen : undefined}
>
  {#snippet footer()}
    {#if match && (confirmed ? match.provider.title !== title : !found.length)}
      <p class="truncate px-2 pb-1.5 text-xs text-(--text)/65" title={match.provider.title}>
        {confirmed ? archive ?? 'Archive' : 'Possible match'}: {match.provider.title}
      </p>
    {/if}
  {/snippet}
</AnimePosterCard>
