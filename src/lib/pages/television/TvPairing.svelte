<script lang="ts">
  import { Cast, Clock3, ScanLine, Wifi } from '@lucide/svelte';
  import logo from '$lib/assets/logo.png';
  import PairingCode from '$lib/ui/media/PairingCode.svelte';
  import { Spinner } from '$lib/ui/spinner';

  let { modules, name, unavailable }: { modules: string; name: string; unavailable: boolean } = $props();
  let delayed = $state(false);

  $effect(() => {
    if (modules) return;
    const timer = setTimeout(() => (delayed = true), 2500);
    return () => clearTimeout(timer);
  });
</script>

<section class="pairing flex size-full items-center justify-between gap-[6vw] px-[9vw] text-white" aria-labelledby="tv-title">
  <div class="min-w-0">
    <div class="flex items-center gap-[1.2vw] text-[3.6vh] font-semibold tracking-tight">
      <img src={logo} class="h-[7vh] w-auto" alt="" /> StreamsPlease
    </div>
    <h1 id="tv-title" class="mt-[7vh] text-[8.8vh] leading-none font-semibold tracking-[-0.05em]">Watch on TV</h1>
    <p class="mt-[4vh] min-h-[14.5vh] max-w-[22em] text-[3.5vh] leading-snug text-white/80">
      In the player on your phone or computer, choose <span class="whitespace-nowrap text-white"><Cast class="inline size-[1em] align-[-0.1em]" /> Watch on TV</span>
      {#if !unavailable}
        and select this TV on the same network.
      {:else}
        and scan this code with your phone.
      {/if}
    </p>
    <p class="mt-[3.5vh] flex min-h-[6.45vh] items-center gap-[1.7vh]" role="status">
      {#if name}
        <Wifi class="size-[4.4vh]" /><span class="text-[4.3vh] font-semibold">{name}</span>
      {:else if unavailable}
        <span class="text-[3vh] text-white/70">Nearby pairing is unavailable.</span>
      {:else}
        <Spinner class="size-[3.4vh]" /><span class="text-[3vh]">Starting nearby pairing…</span>
      {/if}
    </p>
    <p class="mt-[4vh] flex items-center gap-[1.5vh] text-[2.7vh] text-white/70">
      <Clock3 class="size-[3.1vh] shrink-0" /> One use · Expires in 5 minutes
    </p>
    <p class="mt-[7vh] max-w-[34em] text-[2.4vh] leading-snug text-white/55">
      This TV downloads and shares the video over BitTorrent. The host and peers can see its IP address.
      Press Back to return to the app.
    </p>
  </div>
  <div class="grid w-[min(34vw,58vh)] shrink-0 justify-items-center gap-[3vh] text-center">
    {#if modules}
      <PairingCode class="aspect-square size-full" {modules} label="QR code to watch on this TV" />
      <p class="flex items-center gap-[1.2vh] text-[2.9vh] font-medium">
        <ScanLine class="size-[3.4vh]" /> Scan with StreamsPlease
      </p>
    {:else if delayed && name}
      <Cast class="size-[22vh]" strokeWidth={1.2} />
      <p class="text-[3vh] text-white/75">Nearby pairing is available. The QR code needs an internet connection.</p>
    {:else}
      <Spinner class="size-[6vh] border-[0.55vh] motion-reduce:animate-none" />
      <p class="text-[3vh] text-white/75" role="status">Preparing QR code…</p>
    {/if}
  </div>
</section>

<style>
  .pairing {
    background: radial-gradient(ellipse at 82% 34%, #34151b, transparent 58%), #100f12;
  }
</style>
