<script lang="ts">
  import { Check, ShieldCheck } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import { formattedCode } from './types';
  import type { NearbySession } from './session.svelte';

  let { nearby, onCancel }: { nearby: NearbySession; onCancel: () => void } = $props();
  const prompt = $derived(nearby.prompt);

  function focusSection(element: HTMLElement) {
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  }
</script>

{#if prompt}
  <section
    tabindex="-1" {@attach focusSection}
    class="outline-none grid min-w-0 justify-items-center gap-4 text-center text-sm [@media(height<=26rem)]:gap-2" aria-label="Compare pairing codes"
  >
    <div class="grid justify-items-center gap-2" role="status">
      <ShieldCheck class="size-7 text-chart-1 [@media(height<=26rem)]:hidden" />
      <p class="font-medium">Check the code on {prompt.name}</p>
      <p class="text-4xl font-semibold tracking-wider tabular-nums" aria-label="Pairing code">{formattedCode(prompt.digits)}</p>
    </div>
    <p class="max-w-80 leading-relaxed text-(--text)/70">
      Confirm on both devices only if the codes match. Linking merges your profiles and shares your friends list.
    </p>
    {#if nearby.waiting}
      <p class="flex items-center gap-2 py-2" role="status">
        <Spinner class="size-4" /> {nearby.matched ? 'Connecting…' : 'Waiting for the other device…'}
      </p>
      {#if !nearby.matched}<Button variant="ghost" data-mobile-back onclick={onCancel}>Cancel</Button>{/if}
    {:else}
      <div class="flex flex-wrap justify-center gap-2">
        <Button variant="ghost" data-mobile-back onclick={() => void nearby.decide(false)}>Decline</Button>
        <Button class="gap-1.5" onclick={() => void nearby.decide(true)}><Check class="size-4" /> Codes match</Button>
      </div>
    {/if}
  </section>
{/if}
