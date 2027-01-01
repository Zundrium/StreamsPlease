<script lang="ts">
  import { AlertCircle } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import RoomPreparing from '$lib/room/components/RoomPreparing.svelte';
  import PlayerStatus from '$lib/pages/player/PlayerStatus.svelte';
  import type { AppSession } from '$lib/app/session.svelte';
  import { openRelease, releaseName, releasePage } from '$lib/torrent/media';
  import { errorMessage } from '$lib/shared/errors';
  import type { TorrentSource } from '$lib/torrent/types';

  let { engine, episodes, sharing, livePeers, downloadSpeedLabel }: Pick<AppSession, 'engine' | 'episodes' | 'sharing'> & {
    livePeers: number;
    downloadSpeedLabel: string;
  } = $props();

  let pageError = $state('');
  const current = $derived(engine.current);
  const retryEpisode = $derived(episodes.retryEpisode);
  const openingEpisode = $derived(episodes.opening);
  const phase = $derived(engine.phase);
  const waitingForPeers = $derived(
    phase === 'buffering' && engine.stats !== null && Date.now() - engine.stream.bufferingStartedAt > 12_000 &&
    livePeers === 0 && !engine.stats.live?.download_speed.mbps
  );
</script>

{#snippet standardOption()}
  {#if episodes.tryingHdr}
    <Button variant="ghost" size="sm" class="pointer-events-auto mt-4 bg-white/12 text-white hover:bg-white/20 hover:text-white" onclick={episodes.switchToStandard}>
      Use standard now
    </Button>
  {/if}
{/snippet}

{#snippet releaseLink(source: TorrentSource)}
  {#await releasePage(source)}
    {releaseName(source)}
  {:then page}
    {#if page}
      <a class="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-chart-1" href={page} target="_blank" rel="noopener noreferrer"
        onclick={(event) => {
          event.preventDefault();
          pageError = '';
          void openRelease(source).catch(reason => (pageError = errorMessage(reason)));
        }}>{releaseName(source)}</a>
    {:else}
      {releaseName(source)}
    {/if}
  {/await}
  {#if source.seeders !== undefined}<span class="whitespace-nowrap opacity-60">· {source.seeders} {source.seeders === 1 ? 'seeder' : 'seeders'}</span>{/if}
{/snippet}

{#snippet retryActions(waiting = false)}
  {@const next = retryEpisode?.alternates?.[0]}
  <div class="pointer-events-auto mt-4 flex max-w-md flex-col items-center gap-3 text-sm">
    {#if retryEpisode && releaseName(retryEpisode)}
      <p class="wrap-anywhere">
        <span class="block text-xs opacity-60">This torrent isn’t working</span>
        {@render releaseLink(retryEpisode)}
      </p>
      {#if next}
        <p class="wrap-anywhere">
          <span class="block text-xs opacity-60">Try the next one?</span>
          {@render releaseLink(next)}
        </p>
      {:else}
        <p class="text-xs opacity-60">There are no other releases to try for this episode.</p>
      {/if}
    {/if}
    {#if pageError}<p class="text-xs text-chart-5" role="alert">{pageError}</p>{/if}
    <div class="flex flex-wrap justify-center gap-2">
      <Button variant="ghost" size="sm" class="bg-white/12 text-white hover:bg-white/20 hover:text-white" onclick={() => void episodes.retry()}>{waiting ? 'Retry connection' : 'Try again'}</Button>
      {#if next}
        <Button size="sm" onclick={episodes.tryAnotherRelease}>
          Try next release{next.quality && next.quality !== retryEpisode?.quality ? ` in ${next.quality}p` : ''}
        </Button>
      {/if}
    </div>
  </div>
{/snippet}

{#if sharing.preparing}
  <RoomPreparing fileBytes={current?.video.length ?? 0} peers={livePeers} speed={downloadSpeedLabel} />
{:else if phase === 'connecting'}
  <PlayerStatus title={openingEpisode?.episode ? `Opening episode ${openingEpisode.episode}` : 'Opening video'}
    detail={openingEpisode?.hdr ? 'Checking the HDR release' : 'Checking the torrent file list'}>
    {@render standardOption()}
  </PlayerStatus>
{:else if phase === 'error'}
  <div class="pointer-events-none absolute inset-0 z-20 grid place-items-center overflow-y-auto p-6 text-white">
    <div class="center-vignette flex max-w-md flex-col items-center text-center" role="alert">
      <AlertCircle class="size-9 text-chart-5" />
      <h2 class="mt-4 text-lg font-semibold tracking-[-0.02em]">{current ? 'Stream' : 'Episode'} could not start</h2>
      <p class="mt-1.5 text-sm text-white/75 wrap-anywhere">{engine.error}</p>
      {#if current || retryEpisode}{@render retryActions()}{/if}
    </div>
  </div>
{:else if current && phase === 'buffering'}
  <PlayerStatus title={episodes.tryingHdr ? 'Buffering HDR' : 'Buffering'} detail={waitingForPeers ? 'Waiting for the first video pieces' : 'Preparing smooth playback'}>
    <p class="mt-4 text-xs tabular-nums text-white/70">{livePeers} {livePeers === 1 ? 'seeder' : 'seeders'} · ↓ {downloadSpeedLabel}</p>
    {#if episodes.tryingHdr}{@render standardOption()}{:else if waitingForPeers}{@render retryActions(true)}{/if}
  </PlayerStatus>
{:else if current && sharing.waitingLabel}
  <PlayerStatus title={sharing.waitingLabel} detail="The room plays when everyone has loaded">
    {#if sharing.room.canPlayAnyway}
      <Button variant="ghost" size="sm" class="pointer-events-auto mt-4 bg-white/12 text-white hover:bg-white/20 hover:text-white" onclick={sharing.room.playAnyway}>Play anyway</Button>
    {/if}
  </PlayerStatus>
{/if}
