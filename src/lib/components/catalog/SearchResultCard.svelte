<script lang="ts">
  import AnimePosterCard from '$lib/components/catalog/AnimePosterCard.svelte';
  import { CONFIRMED_MATCH_CONFIDENCE, preferredTitle, posterUrl, metadataLabel, type ProviderMatch } from '$lib/catalog';
  import { catalogPage } from '$lib/torrent/providers';
  import { TORRENT_PROVIDERS } from '$lib/settings';
  import type { AniListSearchResult, TorrentProviderId } from '$lib/types';

  let { anime, match, providers, nyaa, verified, checking, onOpen }: {
    anime: AniListSearchResult;
    match?: ProviderMatch;
    providers: TorrentProviderId[];
    nyaa: boolean;
    verified: boolean;
    checking: boolean;
    onOpen: () => void;
  } = $props();
  const confirmed = $derived((match?.confidence ?? 0) >= CONFIRMED_MATCH_CONFIDENCE);
  const sources = $derived(providers.filter((id) => id === 'nyaa' ? nyaa : confirmed));
  const availability = $derived(sources.length
    ? sources.map((id) => TORRENT_PROVIDERS[id].label).join(' · ')
    : !providers.length ? 'Catalog only'
    : checking ? 'Checking availability…' : match ? 'Possible match · review details'
    : !verified ? 'Availability unknown' : providers.includes('nyaa') ? 'Check series details' : 'Not found on SubsPlease');
  const metadata = $derived([
    anime.format ? metadataLabel(anime.format) : '',
    anime.seasonYear,
    anime.episodes ? `${anime.episodes} episodes` : ''
  ].filter(Boolean).join(' · '));
</script>

<AnimePosterCard
  title={preferredTitle(anime)}
  slug={confirmed && match ? match.provider.page : catalogPage(anime.id)}
  anilistId={anime.id}
  imageUrl={posterUrl(anime.coverImage?.extraLarge ?? anime.coverImage?.large ?? '')}
  score={anime.averageScore}
  bottomLeft={availability}
  onOpen={confirmed || nyaa || !checking ? onOpen : undefined}
>
  {#snippet footer()}
    <p class="truncate text-xs text-(--text)/45">{metadata || 'Anime series'}</p>
    {#if match && (confirmed || !nyaa)}
      <p class="mt-2 truncate text-xs text-(--text)/65" title={match.provider.title}>
        {confirmed ? 'SubsPlease' : 'Possible match'}: {match.provider.title}
      </p>
    {/if}
  {/snippet}
</AnimePosterCard>
