<script lang="ts">
  import { onMount } from 'svelte';
  import { ArrowDownToLine, Clock3, Network, Radar, UsersRound } from '@lucide/svelte';
  import type { AppSession } from '$lib/app/session.svelte';
  import type { EpisodePlaybackRequest } from '$lib/player/types';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { downloadRate, loadingStage, startupBuffer, transferDetail } from '$lib/player/streaming/loading';
  import { formatBytes } from '$lib/torrent/media';
  import type { TorrentStats } from '$lib/torrent/types';
  import { Progress } from '$lib/ui/progress';
  import StreamSpinner from './StreamSpinner.svelte';
  import RollingNumber from './RollingNumber.svelte';
  import ReleaseLabel from './ReleaseLabel.svelte';
  import ReleaseActions from './ReleaseActions.svelte';

  let { engine, episodes, episode }: Pick<AppSession, 'engine' | 'episodes'> & {
    episode: EpisodePlaybackRequest;
  } = $props();

  let now = $state(Date.now());
  const current = $derived(engine.phase === 'connecting' ? null : engine.current);
  let stats = $state.raw<TorrentStats | null>(null);
  let sampledStage = '';
  let sampleAt = 0;
  const live = $derived(stats?.live);
  const stage = $derived(loadingStage(current && engine.stats, !!current));
  const speed = $derived(downloadRate(stats));
  const buffer = $derived(startupBuffer(stats, current?.video.length ?? 0));
  const elapsed = $derived(formatPlaybackTime((now - episodes.releaseStartedAt) / 1000));
  const format = $derived([
    episode.quality && episode.quality + 'p', episode.hdr && 'HDR', current && formatBytes(current.video.length)
  ].filter(Boolean).join(' · '));

  $effect.pre(() => {
    const latest = current && engine.stats;
    const time = Date.now();
    if (sampledStage === stage && time < sampleAt) return;
    sampledStage = stage;
    sampleAt = time + 500;
    stats = latest;
  });

  onMount(() => {
    const timer = window.setInterval(() => (now = Date.now()), 1000);
    return () => window.clearInterval(timer);
  });
</script>

<section class="solo-loader no-scrollbar min-h-0 flex-1 overflow-y-auto" aria-label="Loading video" data-remote-float>
  <div class="content">
    <StreamSpinner connected={!!live?.peers} receiving={!!speed.rate} />
    <div class="heading">
      <h2 class="font-semibold tracking-[-0.04em] text-balance" aria-live="polite">{stage}</h2>
      <ReleaseLabel {episode} {current} />
      <div class="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs font-medium text-white/60">
        {#if format}<span>{format}</span><span aria-hidden="true">·</span>{/if}
        <span class="inline-flex items-center gap-1.5 tabular-nums" aria-label="Time waiting {elapsed}">
          <Clock3 class="size-3.5" />{elapsed}
        </span>
      </div>
    </div>

    <div class="telemetry">
      <dl>
        <div title="Seeders reported by the provider when this release was listed">
          <dt><Network />Seeders listed</dt>
          <dd><RollingNumber value={episode.seeders} /></dd>
        </div>
        <div title="Peers discovered for this torrent">
          <dt><Radar />Peers found</dt>
          <dd><RollingNumber value={live?.seen_peers} /></dd>
        </div>
        <div title="Live peer connections, including peers with part of the file">
          <dt><UsersRound />Connected</dt>
          <dd><RollingNumber value={live?.peers} active /></dd>
        </div>
        <div>
          <dt><ArrowDownToLine />Download</dt>
          <dd>
            <RollingNumber value={speed.rate} digits={speed.digits} active />
            {#if speed.unit}<span class="text-xs font-medium tracking-normal text-white/70">{speed.unit}</span>{/if}
          </dd>
        </div>
      </dl>
      <div class="buffer">
        <Progress class="h-1.5 in-data-television:h-1 bg-white/12 [&_[data-slot=progress-indicator]]:bg-emerald-300 motion-reduce:[&_*]:transition-none"
          value={buffer.bytes} max={buffer.target || 1} aria-label="Startup buffer" aria-valuetext={buffer.label} />
        <div class="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs tabular-nums text-white/70">
          {#if current}
            <span>{transferDetail(stats)}</span>
            {#if buffer.target}<span>Start buffer · {buffer.label}</span>{/if}
          {:else}
            <span>Peer stats appear after the file list arrives.</span>
            {#if engine.lookupAttempt > 1}<span>File list request {engine.lookupAttempt}</span>{/if}
          {/if}
        </div>
      </div>
    </div>

    <div class="actions">
      <ReleaseActions {episodes} />
      {#if episode.hdr}
        <p class="text-xs text-white/60">You decide when to switch releases.</p>
      {/if}
    </div>
  </div>
</section>

<style>
  .solo-loader {
    container-type: size;
    display: flex;
    padding-inline: max(1rem, var(--safe-x, 0px));
    text-align: center;
  }

  .content {
    --gap: clamp(1.25rem, 4.6cqh, 2.5rem);
    margin: auto;
    width: min(100%, 44rem);
    min-width: 0;
    padding-block: 1rem max(1rem, 10cqh);
  }

  .heading { margin-top: calc(var(--gap) * .55); }
  h2 { font-size: clamp(1.625rem, 4.2cqh, 2.25rem); line-height: 1.15; margin-bottom: .6rem; }
  .telemetry { max-width: 37rem; margin: var(--gap) auto 0; }
  dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  dl > div { display: flex; flex-direction: column-reverse; gap: .3rem; position: relative; }
  dl > div + div::before {
    content: '';
    position: absolute;
    left: 0;
    top: 15%;
    bottom: 10%;
    width: 1px;
    background: rgb(255 255 255 / 13%);
  }
  dt, dd { display: flex; align-items: center; justify-content: center; gap: .375rem; }
  dt { color: rgb(255 255 255 / 69%); font-size: var(--text-xs); }
  dt :global(svg) { width: .9375rem; height: .9375rem; flex-shrink: 0; }
  dd { align-items: baseline; font-size: 1.875rem; font-weight: 600; letter-spacing: -.035em; }
  .buffer { margin-top: calc(var(--gap) * .79); }
  .actions { margin-top: var(--gap); display: grid; gap: .75rem; }

  @container (width < 33rem) {
    dl { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 1rem; }
    dl > div:nth-child(3)::before { display: none; }
    dd { font-size: 1.625rem; }
    .content { padding-bottom: 1rem; }
  }

  @container (height < 34rem) {
    .content { --gap: 1rem; padding-block: .75rem; }
    dd { font-size: 1.5rem; }
    h2 { margin-bottom: .35rem; font-size: 1.5rem; }
  }

  @container (height < 29rem) {
    .content { --gap: .625rem; padding-block: .35rem; }
    h2 { font-size: 1.25rem; margin-bottom: .15rem; }
    dd { font-size: 1.25rem; }
    dl { row-gap: .625rem; }
    dl > div { gap: .125rem; }
    .buffer { font-size: .6875rem; }
    .buffer > div:last-child { font-size: inherit; margin-top: .25rem; }
    .actions { gap: .4rem; }
  }

  @container (height < 23rem) and (width >= 30rem) {
    .content {
      display: grid;
      grid-template-columns: 2fr 3fr;
      align-items: center;
      gap: .625rem 1rem;
      max-width: 53rem;
      width: 100%;
    }
    .heading { margin-top: 0; }
    .telemetry { grid-area: 1 / 2 / 3; margin-top: 0; width: 100%; }
    .actions { grid-column: span 2; margin-top: 0; gap: .375rem; }
    dl { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: .5rem; }
    dl > div:nth-child(3)::before { display: none; }
  }

  :global([data-television]) .content { --gap: .5rem; max-width: 35rem; }
  :global([data-television]) h2 { font-size: 1.125rem; margin-bottom: 0; }
  :global([data-television]) .telemetry { max-width: 30rem; }
  :global([data-television]) dd { font-size: 1rem; }
  :global([data-television]) dl > div { gap: 0; }
  :global([data-television]) .buffer { font-size: var(--text-xs); }

  @container (height < 23rem) and (width >= 30rem) {
    :global([data-television]) .content { max-width: 42rem; }
    :global([data-television]) dl { row-gap: .375rem; }
  }
</style>
