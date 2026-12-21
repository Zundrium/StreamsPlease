<script lang="ts">
  import type { Snippet } from 'svelte';

  let { id, title, count, heading = 'h2', class: className = '', children }: {
    id: string;
    title: string;
    count?: string;
    heading?: 'h2' | 'h3';
    class?: string;
    children?: Snippet;
  } = $props();
</script>

<header
  data-slot="section-header"
  class="poster-layout grid grid-cols-[1fr_auto_1fr] items-center bg-black py-4 text-white {className}"
>
  <svelte:element this={heading} {id} class="col-start-2 text-center text-2xl font-semibold tracking-[-0.04em]">{title}</svelte:element>
  {#if count}
    <span class="justify-self-end text-xs font-medium whitespace-nowrap text-white/70 tabular-nums sm:text-sm">{count}</span>
  {:else if children}
    <div class="justify-self-end">{@render children()}</div>
  {/if}
</header>
