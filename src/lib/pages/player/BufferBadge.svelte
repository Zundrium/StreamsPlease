<script lang="ts">
  import { TriangleAlert } from '@lucide/svelte';
  import type { BufferWarning } from '$lib/player/streaming/buffer';

  let { warning }: { warning: BufferWarning } = $props();

  const colors = {
    yellow: 'text-yellow-200 ring-yellow-300/50',
    orange: 'text-orange-300 ring-orange-400/60',
    red: 'text-rose-300 ring-rose-400/70'
  };
</script>

<div class="pointer-events-none flex min-h-7 w-fit items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 text-xs font-medium ring-1 ring-inset {colors[warning.level]}"
  data-buffer-level={warning.level}>
  <TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />
  <span class="tabular-nums text-white">{warning.label}</span>
</div>
