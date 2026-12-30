<script lang="ts">
  import { Check, FileVideo2, Play, TvMinimalPlay, Users } from '@lucide/svelte';
  import type { AppSession } from '$lib/app/session.svelte';
  import { isTauri, isTelevision } from '$lib/backend/invoke';
  import { posterUrl } from '$lib/catalog/presentation';
  import { libraryEntryMatches } from '$lib/library/identity';
  import { torrentPieceRanges } from '$lib/torrent/media';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import RoomOverlay from '$lib/room/components/RoomOverlay.svelte';
  import RoomQueue from '$lib/room/components/RoomQueue.svelte';
  import RoomStart from '$lib/room/components/RoomStart.svelte';
  import WatchOnTv from '$lib/room/components/WatchOnTv.svelte';
  import EpisodeStatus from '$lib/pages/player/EpisodeStatus.svelte';
  import NextEpisodePrompt from '$lib/pages/player/NextEpisodePrompt.svelte';
  import NowPlaying from '$lib/pages/player/NowPlaying.svelte';
  import PlayerTransport from '$lib/pages/player/PlayerTransport.svelte';
  import TrackPicker from '$lib/pages/player/TrackPicker.svelte';

  let {
    engine, episodes, progress, layout, controls, sharing, together, library, presence, profile, deviceJoin, openLibrary, onPairTv
  }: Pick<AppSession, 'engine' | 'episodes' | 'progress' | 'layout' | 'controls' | 'sharing' |
    'together' | 'library' | 'presence' | 'profile' | 'deviceJoin' | 'openLibrary'> & { onPairTv: () => void } = $props();

  const current = $derived(engine.current);
  const shownEpisode = $derived(episodes.shown);
  const playback = $derived(engine.playback);
  const playerJoinOffer = $derived(presence.joinOffer);
  const displayedPlaybackProgress = $derived(playback.duration ? (engine.time / playback.duration) * 100 : 0);
  const bufferedPlaybackRanges = $derived(torrentPieceRanges(engine.stats, current, playback.duration));
  const livePeers = $derived(engine.stats?.live?.snapshot.peer_stats.live ?? 0);
  const downloadSpeed = $derived(engine.stats?.live?.download_speed.mbps ?? 0);
  const downloadSpeedLabel = $derived(
    engine.stats?.live?.download_speed.human_readable ??
    (downloadSpeed > 0 ? `${downloadSpeed.toFixed(2)} MiB/s` : '0 B/s')
  );
  const bitrateLabel = $derived(
    engine.tracks.find(track => track.type === 'video')?.codec?.toUpperCase() ??
    (current?.video.name.toLowerCase().endsWith('.mkv') ? 'MKV' : 'AUTO')
  );
</script>

{#snippet streamStatus()}
  {@const quality = episodes.playing?.quality ? `${episodes.playing.quality}p` : ''}
  <div class="flex min-h-7 w-fit flex-wrap items-center gap-x-2.5 gap-y-1 rounded-full bg-white/14 px-3 py-1 text-xs font-medium text-white/85" role="group" aria-label="Stream">
    {#if engine.phase === 'ready' && sharing.downloaded}
      <span class="flex items-center gap-1.5"><Check class="size-3.5 stroke-[2.5]" /> Downloaded</span>
    {:else if engine.phase === 'ready' || engine.phase === 'buffering'}
      <span class="tabular-nums">{livePeers} {livePeers === 1 ? 'seeder' : 'seeders'}</span>
      <span class="tabular-nums">↓ {downloadSpeedLabel}</span>
    {/if}
    <span>{[quality || 'Auto', bitrateLabel].join(' · ')}</span>
  </div>
{/snippet}

<main class="h-full min-h-0 {engine.live && isTauri() ? 'bg-transparent' : 'bg-black'}">
  <section
    bind:this={layout.video}
    class="video-surface relative h-full min-h-0 overflow-hidden {engine.live ? 'live' : ''}"
    aria-label="Video player"
  >
    {#if !engine.live && shownEpisode?.imageUrl}
      <RevealImage class="absolute inset-0 size-full scale-110 object-cover opacity-30 blur-2xl" src={posterUrl(shownEpisode.imageUrl)} alt="" />
    {/if}
    {#if current}
      <Button data-remote-skip variant="ghost" class="absolute inset-0 z-0 h-auto w-full rounded-none bg-transparent hover:bg-transparent" aria-label={playback.paused ? 'Play' : 'Pause'} onclick={controls.press}></Button>
    {/if}

    <div class="player-chrome pointer-events-none absolute inset-0 z-10 text-white transition-opacity duration-300 {controls.visible ? 'opacity-100' : 'opacity-0'}" inert={!controls.visible}>
      {#if !sharing.idle}<div class="player-vignette absolute inset-0" aria-hidden="true"></div>{/if}
      <div class="player-panels absolute inset-x-0 top-(--bar-height) flex flex-col gap-3 px-4 py-3 sm:flex-row sm:justify-between sm:gap-6 roomy:grid roomy:grid-cols-[18rem_minmax(0,1fr)_18rem] roomy:grid-rows-[minmax(0,1fr)] roomy:gap-8 roomy:px-6 roomy:py-4 {current ? 'bottom-[calc(var(--chrome-bottom)+8rem)]' : 'bottom-(--chrome-bottom)'}">
        <div class="{sharing.idle ? 'hidden roomy:flex' : 'flex'} pointer-events-auto max-h-full min-h-0 min-w-0 flex-col gap-5 self-start max-sm:w-full sm:max-roomy:max-w-sm">
          {#if shownEpisode}
            <NowPlaying
              episode={shownEpisode}
              verdict={library.entries.find((entry) => libraryEntryMatches(entry, shownEpisode.anilistId, shownEpisode.slug))?.discoveryVerdict}
              watched={progress.entry ? progress.watched : undefined}
              onWatchedChange={progress.setWatched}
              onBack={episodes.playing ? episodes.returnToDetails : undefined}
            />
          {/if}
          <RoomQueue class="hidden roomy:flex" onAdd={openLibrary} />
        </div>

        <div class="flex min-h-0 min-w-0 {sharing.idle ? 'flex-1' : 'max-roomy:hidden'}">
          {#if sharing.idle}
            <div class="no-scrollbar pointer-events-auto flex max-h-full w-full overflow-y-auto">
              <div class="m-auto flex w-full max-w-md flex-col items-center gap-4 py-4">
                <RoomStart onAdd={openLibrary} />
                {#if isTelevision()}
                  <Button variant="ghost" class="gap-2 bg-(--text)/10 text-(--text)" onclick={onPairTv}><TvMinimalPlay class="size-5" /> Watch on this TV</Button>
                {:else}
                  <WatchOnTv />
                {/if}
              </div>
            </div>
          {/if}
        </div>

        <div class="{sharing.idle ? 'hidden roomy:flex' : 'flex'} pointer-events-auto max-h-full min-h-0 shrink-0 flex-col gap-4 self-start">
          {#if current}{@render streamStatus()}{/if}
          {#if playerJoinOffer}
            {@const { device } = playerJoinOffer}
            {@const joining = profile.handoff.asking?.id === device.id}
            <Button size="sm" class="w-fit shrink-0 gap-1.5" aria-label={`Join here too, in the room on ${device.name}`} disabled={joining} onclick={() => deviceJoin.joinNow(device)}>
              {#if joining}<Spinner class="size-3.5 border-(--bg)/20 border-t-(--bg)" />{:else}<Users class="size-3.5" />{/if}
              Join here too
            </Button>
          {/if}
          <RoomOverlay class="hidden roomy:flex" starting={sharing.idle} preparing={sharing.preparing} />
        </div>
      </div>
    </div>
    <EpisodeStatus {engine} {episodes} {sharing} {livePeers} {downloadSpeedLabel} />

    {#if current}
      {#if playback.paused && engine.phase === 'ready' && !sharing.waitingLabel && !sharing.preparing}
        <Button data-remote-skip size="icon" class="absolute left-1/2 top-1/2 z-10 size-16 -translate-x-1/2 -translate-y-1/2 shadow-xl transition-opacity duration-300 {controls.visible ? 'opacity-100' : 'pointer-events-none opacity-0'}" aria-label="Play" onclick={() => void controls.toggle()}><Play class="size-7" fill="currentColor" /></Button>
      {/if}
      {@const upNext = episodes.upNext}
      {#if episodes.promptVisible && upNext}
        <NextEpisodePrompt
          title={upNext.title}
          episode={upNext.episode}
          imageUrl={posterUrl(upNext.imageUrl)}
          eyebrow={sharing.queued ? 'Next in the queue' : episodes.fromLibrary ? 'From your library' : 'Up next'}
          actionLabel={!sharing.queued && episodes.fromLibrary ? 'Watch episode' : 'Watch next'}
          busy={episodes.starting}
          onDismiss={episodes.dismiss}
          onWatch={episodes.playNext}
        />
      {/if}
      {#snippet episodeSecondaryControls()}
        <WatchOnTv compact />
        <Button
          variant="ghost"
          size="icon"
          class="text-white hover:bg-white/10 hover:text-white"
          aria-label="Open queue"
          aria-haspopup="dialog"
          aria-expanded={together.panel === 'queue'}
          onclick={() => (together.panel = 'queue')}
        >
          <FileVideo2 class="size-4" />
        </Button>
        <Button variant="ghost" size="sm" class="px-2 text-white hover:bg-white/10 hover:text-white sm:px-3" aria-label={`Playback speed ${sharing.speed}×`} disabled={sharing.guest} onclick={() => void controls.cycleSpeed()}>{sharing.speed}×</Button>
        <TrackPicker kind="audio" tracks={engine.tracks} onChange={value => void engine.selectTrack('aid', value)} />
        <TrackPicker kind="sub" tracks={engine.tracks} onChange={value => void engine.selectTrack('sid', value)} />
      {/snippet}
      <PlayerTransport
        currentTime={engine.time}
        duration={playback.duration}
        progress={displayedPlaybackProgress}
        paused={playback.paused}
        muted={playback.muted}
        volume={playback.volume}
        fullscreenMode={layout.fullscreen}
        visible={controls.visible}
        bufferedRanges={bufferedPlaybackRanges}
        segments={progress.markers.segments}
        playbackLabel="Playback"
        transportLocked={sharing.guest}
        onTogglePlayback={controls.toggle}
        onSeekRelative={controls.seekRelative}
        onSeekAbsolute={controls.seekAbsolute}
        onSkipIntro={controls.state === 'active' && engine.phase === 'ready' && sharing.room.role !== 'guest' ? controls.requestSeek : undefined}
        onToggleMute={controls.toggleMute}
        onChangeVolume={controls.changeVolume}
        onToggleFullscreen={() => layout.toggleFullscreen()}
        secondaryControls={episodeSecondaryControls}
      />
    {/if}
  </section>
</main>
