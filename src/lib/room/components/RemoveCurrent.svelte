<script lang="ts">
  import { X } from '@lucide/svelte';
  import { getTogether } from '$lib/social/context';
  import { Button } from '$lib/ui/button';

  let { label, class: className = '' }: { label: string; class?: string } = $props();
  const { queue, room } = getTogether();
</script>

{#if queue.canChangeEpisode}
  <Button
    variant="ghost"
    size="icon"
    class="size-9 bg-transparent {className}"
    title={room.queue?.length ? 'Remove and play the next one' : 'Remove'}
    aria-label={`Remove ${label} from the player`}
    onclick={() => queue.removeCurrent()}
  >
    <X class="size-4" />
  </Button>
{/if}
