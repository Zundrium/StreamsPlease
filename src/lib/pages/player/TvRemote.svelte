<script lang="ts">
  import { BookOpen, LogOut, Pause, Play, Smartphone, TvMinimalPlay } from '@lucide/svelte';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { GUEST_REQUEST_INTERVAL_MS } from '$lib/room/protocol';
  import WatchOnTv from '$lib/room/components/WatchOnTv.svelte';
  import type { WatchTogether } from '$lib/social/together.svelte';
  import { Button } from '$lib/ui/button';
  import { isDesktop } from '$lib/backend/invoke';
  import { Spinner } from '$lib/ui/spinner';

  let { together, openLibrary }: { together: WatchTogether; openLibrary: () => void } = $props();
  const { room } = $derived(together);
  const media = $derived(room.roomState?.media);
  const hosting = $derived(room.role === 'host');
  const connected = $derived(room.inRoom && room.link === 'connected');
  const checking = $derived(room.roomState?.stage === 'check');
  const label = $derived(room.wantsPlay ? 'Pause room' : 'Play room');
  let pending = $state(false);
  $effect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => (pending = false), GUEST_REQUEST_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  });

  function toggle() {
    pending = true;
    if (room.wantsPlay) room.pause();
    else room.play();
  }

  let position = $state(0);
  $effect(() => {
    const state = room.roomState;
    position = room.position;
    if (!connected || !state?.playing) return;
    const timer = window.setInterval(() => (position = room.position), 500);
    return () => window.clearInterval(timer);
  });
  const status = $derived.by(() => {
    if (!connected) return 'Reconnecting to the room…';
    if (hosting && !room.ownDevice) return 'TV disconnected. Choose Watch on TV to reconnect.';
    if (!media) return hosting ? 'Choose a video to play on your TV' : 'Waiting for the host to choose a video';
    if (checking) return 'Confirm Ready on your TV';
    if (!room.wantsPlay) return 'Paused';
    if (room.roomState?.playing) return 'Playing';
    return room.waitingLabel || 'Preparing video';
  });
</script>

<main class="flex h-full flex-col overflow-y-auto bg-(--bg) px-6 py-7 text-center" aria-label="TV remote">
  <div class="remote m-auto flex w-full max-w-sm flex-col items-center gap-6">
    <header class="flex w-full min-w-0 flex-col items-center gap-6">
      <div>
        <h1 class="flex items-center justify-center gap-2 text-sm font-medium text-(--text)/85 dark:text-chart-2">
          <TvMinimalPlay class="size-5" /> TV remote
        </h1>
        <p class="mt-2 text-sm font-semibold">{room.hostName}</p>
        <p class="text-xs text-(--text)/65">{room.roleLabel}</p>
      </div>
      <div class="w-full">
        {#if media}
          <h2 class="line-clamp-2 text-3xl font-semibold tracking-tight wrap-anywhere">{media.title}</h2>
          {#if media.episode}<p class="mt-1 text-(--text)/65">Episode {media.episode}</p>{/if}
        {/if}
        <p class="mt-4 text-sm text-(--text)/70" role="status">{status}</p>
        {#if connected && media && room.roomState}
          <p class="mt-1 text-2xl tabular-nums">{formatPlaybackTime(position)}</p>
        {/if}
      </div>
    </header>
    {#if hosting && !media}
      <Button size="lg" class="gap-2" onclick={openLibrary}><BookOpen class="size-5" /> Choose a video</Button>
    {:else}
      <Button
        size="icon" class="size-24 rounded-full" aria-label={label}
        disabled={!connected || !media || checking || pending}
        onclick={toggle}
      >
        {#if !connected}<Spinner />{:else if room.wantsPlay}<Pause class="size-10" fill="currentColor" />
        {:else}<Play class="size-10" fill="currentColor" />{/if}
      </Button>
    {/if}
    <p class="max-w-64 text-sm leading-relaxed text-(--text)/65">
      {room.error || (hosting ? 'Keep StreamsPlease open and connected to host the room.' : 'Your TV stays connected to the room.')}
      {#if !room.error && !isDesktop()} You can lock this phone.{/if}
    </p>
    <div class="flex flex-col gap-1">
      {#if hosting && !room.ownDevice}<WatchOnTv />{/if}
      <Button variant="ghost" class="gap-2" disabled={!connected || together.connectingTv} onclick={room.watchHere}>
        <Smartphone class="size-4" /> Watch here too
      </Button>
      {#if !hosting}
        <Button variant="ghost" class="gap-2 text-(--text)/70" onclick={() => void together.leave()}>
          <LogOut class="size-4" /> {isDesktop() ? 'Disconnect computer' : 'Disconnect phone'}
        </Button>
      {/if}
    </div>
  </div>
</main>

<style>
  @media (width >= 35rem) and (height <= 34rem) {
    main { padding-block: 0.75rem; }
    .remote {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      max-width: 44rem;
      justify-items: center;
      gap: 1rem 2rem;
    }
    header { gap: 0.5rem; }
    h2 { font-size: 1.5rem; }
    [role='status'] { margin-top: 0.5rem; }
  }
</style>
