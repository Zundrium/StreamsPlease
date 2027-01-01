<script lang="ts">
  import { Film } from '@lucide/svelte';
  import RemoveCurrent from '$lib/room/components/RemoveCurrent.svelte';
  import TasteIndicator from '$lib/catalog/components/TasteIndicator.svelte';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import { Button } from '$lib/ui/button';
  import { Switch } from '$lib/ui/switch';
  import { posterUrl } from '$lib/catalog/presentation';
  import { isTorrentLink } from '$lib/torrent/media';
  import type { DiscoveryVerdict } from '$lib/library/types';
  import type { EpisodePlaybackRequest } from '$lib/player/types';

  let { episode, verdict, watched, onWatchedChange, onBack }: {
    episode: EpisodePlaybackRequest;
    verdict?: DiscoveryVerdict;
    watched?: boolean;
    onWatchedChange: (watched: boolean) => void;
    onBack?: () => void;
  } = $props();

  const linked = $derived(isTorrentLink(episode));
  const backLabel = $derived(linked ? 'Back to your library' : `Back to the details page for ${episode.title}`);
</script>

<div class="flex min-w-0 shrink-0 items-start gap-3">
  <Button variant="surface" class="poster-art w-11 shrink-0 rounded-lg bg-white/10 focus-visible:outline-2 focus-visible:outline-white roomy:w-16 roomy:rounded-xl" aria-label={backLabel} disabled={!onBack} onclick={onBack}>
    <Film class="absolute inset-0 m-auto size-5 text-white/55" />
    {#if episode.imageUrl}<RevealImage src={posterUrl(episode.imageUrl)} alt="" />{/if}
    <TasteIndicator {verdict} decorative class="absolute bottom-1 left-1 size-5 [&_svg]:size-3" />
  </Button>
  <div class="min-w-0 flex-1">
    <Button variant="surface" class="block max-w-full text-left focus-visible:outline-2 focus-visible:outline-white" aria-label={backLabel} disabled={!onBack} onclick={onBack}>
      <strong class="line-clamp-2 text-sm font-semibold tracking-[-0.02em] wrap-anywhere roomy:text-lg roomy:leading-6">{episode.title}</strong>
    </Button>
    <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-white/75">
      {#if episode.episode && !episode.movie}<span>Episode {episode.episode}</span>{/if}
      {#if watched !== undefined}
        <label class="inline-flex items-center gap-1.5">
          <Switch
            class="h-5 w-9 [&_[data-slot=switch-thumb]]:size-4 [&_[data-slot=switch-thumb]][data-state=checked]:translate-x-4"
            checked={watched}
            aria-label={watched ? 'Mark as unwatched' : 'Mark as watched'}
            onCheckedChange={onWatchedChange}
          />
          {watched ? 'Watched' : 'Unwatched'}
        </label>
      {/if}
    </div>
  </div>
  <RemoveCurrent label={episode.title} class="text-white/80 hover:bg-white/15 hover:text-white" />
</div>
