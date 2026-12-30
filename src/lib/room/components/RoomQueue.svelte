<script lang="ts">
  import { Play, Plus, X } from '@lucide/svelte';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import { Button } from '$lib/ui/button';
  import { posterUrl } from '$lib/catalog/presentation';
  import RemoveCurrent from '$lib/room/components/RemoveCurrent.svelte';
  import { getTogether } from '$lib/social/context';
  import { mediaLabel } from '$lib/torrent/media';

  let { onAdd, showCurrent = false, class: className = '' }: {
    onAdd: () => void;
    showCurrent?: boolean;
    class?: string;
  } = $props();
  const together = getTogether();
  const { room } = together;
  const items = $derived(room.queue ?? []);
  const current = $derived(together.queue.current);
</script>

{#snippet episodeRow(imageUrl: string, title: string, detail: string)}
  <span class="poster-art w-9 shrink-0 rounded-md bg-(--text)/8">
    {#if imageUrl}<RevealImage src={posterUrl(imageUrl)} alt="" />{/if}
  </span>
  <span class="min-w-0 flex-1">
    <strong class="block truncate text-sm font-medium">{title}</strong>
    {#if detail}<small class="block truncate text-xs text-(--text)/65">{detail}</small>{/if}
  </span>
{/snippet}

<section class="flex min-h-0 min-w-0 flex-col gap-2 {className}" aria-label="Queue">
  <div class="flex shrink-0 items-center justify-between gap-3">
    <h3 class="text-sm font-semibold">Queue {#if items.length}<span class="ml-1 font-normal tabular-nums text-(--text)/60">{items.length}</span>{/if}</h3>
    <Button variant="ghost" size="icon" class="size-9 bg-(--text)/10 text-(--text) hover:bg-(--text)/20" title="Add a series" aria-label="Add a series from your library" onclick={onAdd}><Plus class="size-4.5" /></Button>
  </div>
  {#if showCurrent && current}
    <div class="flex min-w-0 shrink-0 items-center gap-3">
      {@render episodeRow(current.imageUrl, current.title, `${current.episode ? `Episode ${current.episode} · ` : ''}Playing now`)}
      <RemoveCurrent label={mediaLabel(current)} />
    </div>
  {/if}
  {#if items.length}
    <ol class="no-scrollbar grid min-h-0 min-w-0 gap-1.5 overflow-y-auto">
      {#each items as item (item.id)}
        {@const added = room.active ? `Added by ${item.addedBy === room.selfId ? 'you' : item.addedByName}` : ''}
        <li class="flex min-w-0 items-center gap-3">
          {@render episodeRow(item.imageUrl, item.title, [item.episode && `Episode ${item.episode}`, added].filter(Boolean).join(' · '))}
          {#if together.queue.canChangeEpisode && !current}
            <Button variant="ghost" size="icon" class="size-9 bg-transparent" title="Play" aria-label={`Play ${mediaLabel(item)}`} onclick={() => together.queue.play(item.id)}><Play class="size-4" fill="currentColor" /></Button>
          {/if}
          {#if room.role !== 'guest' || item.addedBy === room.selfId}
            <Button variant="ghost" size="icon" class="size-9 bg-transparent" title="Remove" aria-label={`Remove ${mediaLabel(item)} from the queue`} onclick={() => together.queue.remove(item.id)}><X class="size-4" /></Button>
          {/if}
        </li>
      {/each}
    </ol>
  {:else}
    <p class="text-sm text-(--text)/65">Nothing is waiting. Add a series from your library.</p>
  {/if}
</section>
