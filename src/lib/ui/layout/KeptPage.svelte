<script module lang="ts">
  import { untrack } from 'svelte';

  export function whileShown<T>(shown: () => boolean, read: () => T): () => T {
    let kept = untrack(read);
    return () => shown() ? (kept = read()) : kept;
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { isTelevision } from '$lib/backend/invoke';

  let { hidden, children }: { hidden: boolean; children: Snippet } = $props();

  let page = $state<HTMLElement>();
  let focused: HTMLElement | null = null;

  $effect(() => {
    if (hidden) leave();
    else if (!isTelevision() && focused?.isConnected) focused.focus({ preventScroll: true });
  });

  function leave() {
    const { activeElement } = document;
    focused = activeElement instanceof HTMLElement && page?.contains(activeElement) ? activeElement : null;
    focused?.blur();
  }
</script>

<div
  bind:this={page}
  data-kept-page={hidden ? 'hidden' : 'shown'}
  aria-hidden={hidden || undefined}
  class={hidden ? 'pointer-events-none absolute inset-0 [content-visibility:hidden]' : 'h-full min-h-0'}
>
  {@render children()}
</div>
