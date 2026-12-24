<script lang="ts">
  import { ListPlus, Play, X } from '@lucide/svelte';
  import RevealImage from '$lib/components/shared/RevealImage.svelte';
  import { Button } from '$lib/components/ui/button';
  import { posterUrl } from '$lib/catalog';
  import { getTogether } from '$lib/social/context';
  import type { EpisodePlaybackRequest } from '$lib/types';

  let { suggestion }: { suggestion: EpisodePlaybackRequest | null } = $props();
  const together = getTogether();
  const { room } = together;
  const items = $derived(room.queue ?? []);
  const host = $derived(room.role === 'host');
  const suggested = $derived(suggestion && !together.isQueued(suggestion) ? suggestion : null);
</script>

<section class="grid min-w-0 gap-2" aria-label="Up next">
  <h3 class="text-sm font-medium">Up next</h3>
  {#if items.length}
    <ol class="grid min-w-0 gap-1.5">
      {#each items as item (item.id)}
        <li class="flex min-w-0 items-center gap-3 rounded-2xl bg-(--text)/6 p-2">
          <span class="poster-art grid w-8 shrink-0 place-items-center rounded-md bg-(--text)/8">
            {#if item.imageUrl}<RevealImage src={posterUrl(item.imageUrl)} alt="" />{/if}
          </span>
          <span class="min-w-0 flex-1">
            <strong class="block truncate text-sm font-medium">{item.title}</strong>
            <small class="block truncate text-xs text-(--text)/60">Episode {item.episode} · Added by {item.addedBy === room.selfId ? 'you' : item.addedByName}</small>
          </span>
          {#if host}
            <Button variant="ghost" size="icon" class="size-9" title="Play now" aria-label={`Play ${item.title} episode ${item.episode} now`} onclick={() => room.playQueued(item.id)}><Play class="size-4" fill="currentColor" /></Button>
          {/if}
          {#if host || item.addedBy === room.selfId}
            <Button variant="ghost" size="icon" class="size-9" title="Remove" aria-label={`Remove ${item.title} episode ${item.episode} from the queue`} onclick={() => together.dequeue(item.id)}><X class="size-4" /></Button>
          {/if}
        </li>
      {/each}
    </ol>
  {:else}
    <p class="text-sm text-(--text)/55">Everyone can add episodes from a series page. They play in order.</p>
  {/if}
  {#if suggested}
    <Button variant="ghost" class="min-w-0 max-w-full justify-start gap-2" onclick={() => together.enqueue(suggested)}>
      <ListPlus class="size-4 shrink-0" /><span class="truncate">Add {suggested.title} · Episode {suggested.episode}</span>
    </Button>
  {/if}
</section>
