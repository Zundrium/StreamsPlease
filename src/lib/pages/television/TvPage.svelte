<script lang="ts">
  import { onMount } from 'svelte';
  import { CircleCheck, Pause, RefreshCw, TvMinimalPlay } from '@lucide/svelte';
  import { TvSession } from '$lib/app/playback/tv-session.svelte';
  import { isTauri } from '$lib/backend/invoke';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { mediaLabel } from '$lib/torrent/media';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import TvPairing from '$lib/pages/television/TvPairing.svelte';
  import TvConfirmation from '$lib/pages/television/TvConfirmation.svelte';

  let { onExit }: { onExit: (closed: () => Promise<void>) => void } = $props();
  const tv: TvSession = new TvSession(() => onExit(() => tv.room.closing));
  const { engine, room } = tv;
  const live = $derived(engine.live && tv.media);
  const title = $derived(tv.media ? mediaLabel(tv.media) : '');
  const speed = $derived(engine.stats?.live?.download_speed.human_readable);
  const reconnecting = $derived(room.link === 'reconnecting');
  const showRoom = $derived(room.hostName && (!tv.ready || !room.roomState?.playing));
  let showOffline = $state(false);
  $effect(() => {
    if (!tv.offline) return;
    showOffline = true;
    const timer = setTimeout(() => (showOffline = false), 6_000);
    return () => clearTimeout(timer);
  });
  const message = $derived(room.error || (room.closeReason === 'hostLost' ? 'The host is no longer reachable.'
    : room.closeReason === 'removed' ? 'The host removed you from the room.' : 'The room has ended.'));
  onMount(tv.mount);
</script>

{#snippet status(label: string, detail = '', action = '')}
  <section class="grid max-w-[76vw] justify-items-center gap-[3.2vh] text-center" role="status">
    {#if action}<TvMinimalPlay class="size-[8vh]" />{:else}<Spinner class="size-[6vh] border-[0.55vh] motion-reduce:animate-none" />{/if}
    <h1 class="line-clamp-2 text-[5.8vh] leading-tight font-semibold tracking-tight wrap-anywhere">{label}</h1>
    {#if detail}<p class="max-w-[35em] text-[3.4vh] leading-snug text-white/80 wrap-anywhere">{detail}</p>{/if}
    {#if action}
      <Button class="mt-[1vh] h-[8vh] gap-[1.4vh] rounded-full px-[4vh] text-[3vh]" onclick={() => tv.press()}>
        {#if tv.checking}<CircleCheck class="size-[3.6vh]" />{:else}<RefreshCw class="size-[3.2vh]" />{/if}{action}
      </Button>
    {/if}
  </section>
{/snippet}

<main class="relative grid h-dvh w-full place-items-center overflow-hidden text-white {live && isTauri() ? 'bg-transparent' : 'bg-(--bg)'}" aria-label="Watch on this TV">
  {#if (tv.offline && (showOffline || tv.paused)) || (reconnecting && live) || showRoom}
    <div class="absolute top-[6vh] left-[6vw] max-w-[88vw] truncate rounded-full bg-black/70 px-[2.4vh] py-[1vh] text-[2.8vh]" role="status">
      {#if tv.offline}Host offline · OK to play or pause · Back for a new code
      {:else if reconnecting}Reconnecting to {room.hostName}…
      {:else}{room.hostName}{/if}
    </div>
  {/if}
  {#if tv.disconnected}
    {@render status('Connect a device', message, 'Show a new code')}
  {:else if room.role !== 'guest' && !tv.offline}
    {#if tv.nearby.prompt}
      <TvConfirmation {tv} />
    {:else if tv.modules || tv.nearby.name}
      <TvPairing modules={tv.modules} name={tv.nearby.name} unavailable={Boolean(tv.nearby.error)} />
    {:else}
      {@render status(tv.joining ? 'Joining the room' : 'Getting ready to pair', tv.nearby.error)}
    {/if}
  {:else if reconnecting && !live}
    {@render status('Reconnecting to the host', title)}
  {:else if !tv.media}
    {@render status('You’re in the room', 'Choose a video on the host device.')}
  {:else if engine.phase === 'error'}
    {@render status('Couldn’t load the video', engine.error, 'Try again')}
  {:else if !tv.ready}
    {@render status(title, speed ? 'Buffering · ↓ ' + speed : 'Finding peers…')}
  {:else if tv.checking && !tv.confirmed}
    {@render status('Ready to watch?', title, 'Ready')}
  {:else if room.wantsPlay && !room.roomState?.playing}
    {@render status(title, room.waitingLabel || 'Waiting for the room')}
  {:else if tv.paused}
    <div class="absolute inset-x-0 bottom-0 flex items-center gap-[2.4vh] bg-linear-to-t from-black/90 to-transparent px-[6vw] pt-[12vh] pb-[7vh]" role="status">
      <Pause fill="currentColor" class="size-[5vh] shrink-0" /><span class="sr-only">Paused</span>
      <span class="min-w-0 truncate text-[4.4vh] font-semibold">{title}</span>
      <span class="ml-auto text-[3.8vh] tabular-nums">{formatPlaybackTime(engine.time)}</span>
    </div>
  {/if}
</main>
