<script lang="ts">
  import AnimePosterCard from '$lib/components/catalog/AnimePosterCard.svelte';
  import { airingNow } from '$lib/components/catalog/AiringBar.svelte';
  import { airingBadge, airingDateTimestamp } from '$lib/catalog/airing';
  import { CONFIRMED_MATCH_CONFIDENCE, preferredTitle, posterSources, type ProviderMatch } from '$lib/catalog';
  import { catalogPage } from '$lib/torrent/providers';
  import { TORRENT_PROVIDERS } from '$lib/settings';
  import type { AniListSearchResult, LibraryEntry, TorrentProviderId } from '$lib/types';

  let { anime, match, entry, providers, nyaa, verified, checking, onOpen }: {
    anime: AniListSearchResult;
    match?: ProviderMatch;
    entry?: LibraryEntry;
    providers: TorrentProviderId[];
    nyaa: boolean;
    verified: boolean;
    checking: boolean;
    onOpen: () => void;
  } = $props();
  const confirmed = $derived((match?.confidence ?? 0) >= CONFIRMED_MATCH_CONFIDENCE);
  const sources = $derived(providers.filter((id) => id === 'nyaa' ? nyaa : confirmed));
  const availability = $derived(sources.length
    ? sources.includes('nyaa') ? TORRENT_PROVIDERS.nyaa.label : ''
    : !providers.length ? 'Catalog only'
    : checking ? 'Checking availability…' : match ? 'Possible match · review details'
    : !verified ? 'Availability unknown' : providers.includes('nyaa') ? 'Check series details' : 'Not found on SubsPlease');
  const title = $derived(preferredTitle(anime));
</script>

<AnimePosterCard
  {title}
  {entry}
  verdict={entry?.discoveryVerdict}
  slug={confirmed && match ? match.provider.page : catalogPage(anime.id)}
  anilistId={anime.id}
  malId={anime.idMal}
  episodes={anime.episodes}
  {...posterSources(anime.coverImage?.extraLarge, anime.coverImage?.large)}
  score={anime.averageScore}
  airing={airingBadge(anime.status, airingDateTimestamp(anime.endDate), airingNow())}
  subsplease={sources.includes('subsplease')}
  notice={availability}
  onOpen={confirmed || nyaa || !checking ? onOpen : undefined}
>
  {#snippet footer()}
    {#if match && (confirmed ? match.provider.title !== title : !nyaa)}
      <p class="truncate px-2 pb-1.5 text-xs text-(--text)/65" title={match.provider.title}>
        {confirmed ? 'SubsPlease' : 'Possible match'}: {match.provider.title}
      </p>
    {/if}
  {/snippet}
</AnimePosterCard>
