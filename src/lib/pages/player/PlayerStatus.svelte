<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Spinner } from '$lib/ui/spinner';

  let { title, detail, children }: { title: string; detail: string; children?: Snippet } = $props();
</script>

<div class="pointer-events-none absolute inset-0 z-20 grid place-items-center p-6 text-white" role="status" aria-live="polite">
  <div class="center-vignette flex max-w-md flex-col items-center text-center">
    <Spinner class="size-11 border-[3px] border-white/15 border-t-white" />
    <h2 class="mt-5 text-lg font-semibold tracking-[-0.02em]">{title}</h2>
    <p class="mt-1.5 text-sm text-white/70">{detail}</p>
    {@render children?.()}
  </div>
</div>
