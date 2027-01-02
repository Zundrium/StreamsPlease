<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Spinner } from '$lib/ui/spinner';

  let { title, detail, choices = false, children }: {
    title: string; detail: string; choices?: boolean; children?: Snippet;
  } = $props();
</script>

<div class="player-status pointer-events-none absolute inset-0 z-20 grid place-items-center p-6 text-white" class:choices role="status" aria-live="polite">
  <div class="center-vignette flex max-w-md flex-col items-center text-center">
    <Spinner data-status-spinner class="size-11 border-[3px] border-white/15 border-t-white" />
    <h2 class="mt-5 text-lg font-semibold tracking-[-0.02em]">{title}</h2>
    <p class="mt-1.5 text-sm text-white/70">{detail}</p>
    {@render children?.()}
  </div>
</div>

<style>
  .choices { z-index: 30; }

  @media (height < 42rem) {
    .choices {
      align-items: end;
      padding-block: 0;
      bottom: calc(var(--chrome-bottom) + 6.5rem);
    }

    .choices .center-vignette { max-width: 44rem; }
    .choices .center-vignette::before { inset-block: -3rem; }
    .choices h2 { margin-top: 0; }
    .choices :global(:is([data-status-spinner], .status-extra)) { display: none; }
  }

  @media (height < 42rem) and (width < 35rem) {
    .choices { bottom: calc(var(--chrome-bottom) + 8.75rem); padding-inline: 1rem; }
  }
</style>
