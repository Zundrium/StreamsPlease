<script lang="ts">
  import { ExternalLink } from '@lucide/svelte';
  import { errorMessage } from '$lib/shared/errors';
  import { displayRelease, openRelease, releasePage } from '$lib/torrent/media';
  import type { CurrentTorrent } from '$lib/torrent/types';
  import type { EpisodePlaybackRequest } from '$lib/player/types';

  let { episode, current }: { episode: EpisodePlaybackRequest; current: CurrentTorrent | null } = $props();
  const name = $derived(displayRelease(episode, current));
  const page = $derived(releasePage(episode));
  let error = $state('');

  function visit(event: MouseEvent) {
    event.preventDefault();
    error = '';
    void openRelease(episode).catch(reason => (error = errorMessage(reason)));
  }
</script>

<p class="max-h-16 overflow-y-auto text-sm leading-5 text-pretty wrap-anywhere text-white/75" title={name} dir="auto">
  {#await page}
    {name}
  {:then url}
    {#if url}
      <a href={url} target="_blank" rel="noopener noreferrer" onclick={visit}
        class="underline decoration-white/35 underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-chart-1">
        {name}<ExternalLink class="ms-1.5 inline size-3.5 align-[-.12em]" />
      </a>
    {:else}
      {name}
    {/if}
  {/await}
</p>
{#if error}<p class="text-xs text-chart-5" role="alert">{error}</p>{/if}
