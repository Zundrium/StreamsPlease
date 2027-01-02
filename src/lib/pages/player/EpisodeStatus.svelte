<script lang="ts">
  import { AlertCircle } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import PlayerStatus from '$lib/pages/player/PlayerStatus.svelte';
  import type { AppSession } from '$lib/app/session.svelte';
  import ReleaseLabel from './ReleaseLabel.svelte';
  import ReleaseActions from './ReleaseActions.svelte';

  let { engine, episodes, sharing, livePeers, downloadSpeedLabel }: Pick<AppSession, 'engine' | 'episodes' | 'sharing'> & {
    livePeers: number;
    downloadSpeedLabel: string;
  } = $props();

  const current = $derived(engine.current);
  const retryEpisode = $derived(episodes.retryEpisode);
  const openingEpisode = $derived(episodes.opening);
  const phase = $derived(engine.phase);
  const waitingLong = $derived(
    phase === 'buffering' && engine.stats !== null && Date.now() - engine.stream.bufferingStartedAt > 12_000
  );
  const waitingForPeers = $derived(waitingLong && livePeers === 0 && !engine.stats?.live?.download_speed.mbps);
  const knownSlow = $derived(phase === 'buffering' && Boolean(engine.buffer?.slow));
  const canSwitch = $derived((waitingLong || knownSlow) && engine.frameShown && retryEpisode !== null);
  const bufferingDetail = $derived.by(() => {
    if (canSwitch) return 'The app keeps trying. You can wait or choose another release and keep your place.';
    return waitingForPeers ? 'Waiting for the first video pieces' : 'Preparing smooth playback';
  });
</script>

{#snippet retryActions()}
  <div class="pointer-events-auto mt-4 flex w-full flex-col items-center gap-4" data-remote-float>
    {#if retryEpisode}
      <div class="status-extra"><ReleaseLabel episode={retryEpisode} {current} /></div>
      <ReleaseActions {episodes} retry lowerQuality={engine.frameShown} />
    {:else if current}
      <Button variant="ghost" size="sm" class="bg-white/12 text-white hover:bg-white/20 hover:text-white" onclick={() => void episodes.retry()}>
        Try again
      </Button>
    {/if}
  </div>
{/snippet}

{#if phase === 'connecting'}
  <PlayerStatus title={openingEpisode?.episode ? `Opening episode ${openingEpisode.episode}` : 'Opening video'}
    detail={openingEpisode?.hdr ? 'Checking the HDR release' : 'Checking the torrent file list'} />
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
  <PlayerStatus title="Buffering" detail={bufferingDetail} choices={canSwitch}>
    <p class="status-extra mt-4 text-xs tabular-nums text-white/70">{livePeers} {livePeers === 1 ? 'peer' : 'peers'} · ↓ {downloadSpeedLabel}</p>
    {#if waitingForPeers || canSwitch}{@render retryActions()}{/if}
  </PlayerStatus>
{:else if current && sharing.waitingLabel}
  <PlayerStatus title={sharing.waitingLabel} detail="The room plays when everyone has loaded">
    {#if sharing.room.canPlayAnyway}
      <Button variant="ghost" size="sm" class="pointer-events-auto mt-4 bg-white/12 text-white hover:bg-white/20 hover:text-white" onclick={sharing.room.playAnyway}>Play anyway</Button>
    {/if}
  </PlayerStatus>
{/if}
