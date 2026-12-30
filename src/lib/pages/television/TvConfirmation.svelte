<script lang="ts">
  import { Check, ShieldCheck } from '@lucide/svelte';
  import { formattedCode } from '$lib/nearby/types';
  import type { TvSession } from '$lib/app/playback/tv-session.svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  let { tv }: { tv: TvSession } = $props();
  const prompt = $derived(tv.nearby.prompt);
</script>

{#if prompt}
  <section class="grid max-w-[82vw] justify-items-center gap-[3vh] text-center" aria-label="Compare pairing codes">
    <ShieldCheck class="size-[8vh]" />
    <h1 class="text-[5.5vh] leading-tight font-semibold tracking-tight">Connect to {prompt.name}?</h1>
    <p class="text-[3.3vh] text-white/75">Check that both screens show the same code.</p>
    <p class="text-[14vh] leading-tight font-semibold tracking-wider tabular-nums" aria-label="Pairing code" role="status">
      {formattedCode(prompt.digits)}
    </p>
    {#if tv.nearby.error}<p role="alert" class="text-[3vh]">{tv.nearby.error}</p>{/if}
    {#if tv.nearby.waiting}
      <p role="status" class="flex h-[8vh] items-center gap-[2vh] text-[3.3vh]">
        <Spinner class="size-[4vh]" /> {tv.nearby.matched ? 'Connecting…' : 'Waiting for confirmation…'}
      </p>
    {:else}
      <Button class="h-[8vh] gap-[1.5vh] rounded-full bg-white px-[4vh] text-[3.2vh] text-black hover:bg-white/90" onclick={() => tv.press()}>
        <Check class="size-[4vh]" /> OK if the codes match
      </Button>
    {/if}
    <p class="text-[2.9vh] text-white/70">Press Back to cancel</p>
  </section>
{/if}
