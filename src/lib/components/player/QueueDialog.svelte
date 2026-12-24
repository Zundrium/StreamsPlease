<script lang="ts">
  import { Play, X } from '@lucide/svelte';
  import RoomQueue from '$lib/components/room/RoomQueue.svelte';
  import { Badge } from '$lib/components/ui/badge';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent } from '$lib/components/ui/card';
  import { getTogether } from '$lib/social/context';
  import type { EpisodePlaybackRequest } from '$lib/types';

  let { title, detail, suggestion, onClose }: {
    title: string;
    detail: string;
    suggestion: EpisodePlaybackRequest | null;
    onClose: () => void;
  } = $props();

  const together = getTogether();
  const count = $derived(1 + (together.room.queue?.length ?? 0));
</script>

<div
  class="absolute inset-0 z-50 grid place-items-center bg-black/70 p-5 backdrop-blur-sm"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}
>
  <Card class="max-h-full w-full min-w-0 max-w-lg overflow-auto bg-(--bg-elevated) text-(--text) shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="queue-title">
    <div class="flex items-center justify-between border-b border-(--text)/8 px-5 py-4">
      <div>
        <span class="text-[10px] uppercase tracking-[0.16em] text-(--text)/35">{count} {count === 1 ? 'episode' : 'episodes'}</span>
        <h2 id="queue-title" class="font-medium">Queue</h2>
      </div>
      <Button variant="ghost" size="icon" class="size-9" aria-label="Close queue" onclick={onClose}><X class="size-4" /></Button>
    </div>
    <CardContent class="gap-4 p-4">
      <div class="flex items-center gap-3 rounded-2xl bg-(--text)/6 p-3">
        <span class="relative hidden aspect-video w-24 shrink-0 place-items-center overflow-hidden rounded-xl bg-black text-white sm:grid">
          <Play class="size-5" fill="currentColor" />
          <small class="absolute left-2 top-1.5 text-[8px] tracking-widest text-white/55">NOW</small>
        </span>
        <span class="flex min-w-0 flex-1 flex-col">
          <strong class="truncate text-sm">{title}</strong>
          <small class="mt-1 text-(--text)/38">{detail}</small>
        </span>
        <Badge>Playing</Badge>
      </div>
      {#if together.canQueue}<RoomQueue {suggestion} />{/if}
    </CardContent>
  </Card>
</div>
