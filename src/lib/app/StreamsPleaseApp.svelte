<script lang="ts">
  import { onMount } from 'svelte';
  import { AppSession } from '$lib/app/session.svelte';
  import { mountWindow } from '$lib/app/window-events';
  import AppNavigation from '$lib/app/AppNavigation.svelte';
  import { canJoinRoom } from '$lib/sync/handoff.svelte';
  import ContinueBar from '$lib/app/ContinueBar.svelte';
  import DiscoveryPage from '$lib/pages/discovery/DiscoveryPage.svelte';
  import LibraryPage from '$lib/pages/library/LibraryPage.svelte';
  import PlayerPage from '$lib/pages/player/PlayerPage.svelte';
  import TrailerOverlay from '$lib/pages/player/TrailerOverlay.svelte';
  import SeasonPage from '$lib/pages/schedule/SeasonPage.svelte';
  import TitlesPage from '$lib/pages/titles/TitlesPage.svelte';
  import SearchPage from '$lib/pages/search/SearchPage.svelte';
  import AccountSettingsPage from '$lib/pages/settings/AccountSettingsPage.svelte';
  import RatingDialog from '$lib/ratings/components/RatingDialog.svelte';
  import RoomPanel from '$lib/room/components/RoomPanel.svelte';
  import DevicesPanel from '$lib/sync/components/DevicesPanel.svelte';
  import ProviderPrompt from '$lib/sync/components/ProviderPrompt.svelte';
  import SocialNotices from '$lib/social/components/SocialNotices.svelte';
  import VpnPanel from '$lib/vpn/components/VpnPanel.svelte';
  import UpdateStatus from '$lib/updates/components/UpdateStatus.svelte';

  const app = new AppSession();
  const { catalog, library, releases, preferences, progress, controls, layout, trailers, episodes, engine } = app;
  const { sharing, room, together, presence, profile, deviceJoin, openLibrary, updates, libraryProfiles } = app;
  const details = $derived({
    libraryEntries: library.entries,
    loadSeriesLinks: catalog.loadSeriesLinks,
    loadShow: releases.loadShow,
    onPlay: episodes.request,
    onPlayTrailer: trailers.play,
    onToggleLibrary: library.toggleShow,
    onSetDiscoveryVerdict: library.setVerdict,
    onToggleWatched: progress.toggleWatched,
    onMarkSeriesWatched: progress.markSeries,
    onShowLoaded: library.syncShow,
    preferredQuality: preferences.quality,
    sourceSetup: app.sourceSetup,
    openSlug: app.openSlug,
    onOpenConsumed: () => (app.openSlug = '')
  });
  const season = { loadSeason: catalog.loadSeason, loadIndex: releases.loadIndex, loadSchedule: releases.loadSchedule };
  const offer = $derived(presence.offer);
  const placement = $derived(layout.placement);
  const overVideo = $derived(layout.overVideo);

  let profileRequests = $state(0);
  let openProfiles = $state(false);

  async function manageProfiles() {
    openProfiles = true;
    profileRequests++;
    await app.navigate('account');
    if (app.view !== 'account') openProfiles = false;
  }

  onMount(() => mountWindow(app));
</script>

<div
  inert={app.panelOpen}
  class="app-shell grid min-h-0 grid-cols-[minmax(0,1fr)] overflow-hidden text-(--text)"
  class:over-video={overVideo}
  class:fullscreen={layout.fullscreen}
  class:cursor-none={overVideo && !controls.visible}
  role="presentation"
  onpointermove={overVideo ? controls.pointer : undefined}
  onpointerdown={overVideo ? controls.reveal : undefined}
  onpointerleave={overVideo ? controls.conceal : undefined}
  onfocusin={overVideo ? controls.reveal : undefined}
>
  <AppNavigation
    activeView={app.view}
    onNavigate={app.navigate}
    {overVideo}
    visible={!overVideo || controls.visible}
    fullscreen={layout.fullscreen}
    online={Boolean(app.social.code)}
    devicesOnline={profile.handoff.onlineCount}
    roomPeople={room.active ? room.roster.length : 0}
    onOpenDevices={() => (together.panel = 'devices')}
    vpn={app.vpn}
    profiles={libraryProfiles}
    onManageProfiles={() => void manageProfiles()}
    onOpenVpn={() => (together.panel = 'vpn')}
    onOpenRoom={() => (together.panel = 'room')}
    onOpenFriends={() => (together.panel = 'friends')}
  />

  <div bind:this={layout.content} class="relative min-h-0 overflow-hidden">
    {#if app.view === 'discovery'}
      {#if layout.inline && placement}
        <span class="pointer-events-none absolute inset-x-0 top-0 z-0 bg-(--bg)" style={`height:${Math.max(0, placement.top)}px`} aria-hidden="true"></span>
        <span class="pointer-events-none absolute inset-x-0 bottom-0 z-0 bg-(--bg)" style={`top:${Math.max(0, placement.top + placement.height)}px`} aria-hidden="true"></span>
        <span class="pointer-events-none absolute left-0 z-0 bg-(--bg)" style={`top:${placement.top}px;width:${Math.max(0, placement.left)}px;height:${placement.height}px`} aria-hidden="true"></span>
        <span class="pointer-events-none absolute right-0 z-0 bg-(--bg)" style={`left:${Math.max(0, placement.left + placement.width)}px;top:${placement.top}px;height:${placement.height}px`} aria-hidden="true"></span>
      {:else if !trailers.state}
        <span class="pointer-events-none absolute inset-0 z-0 bg-(--bg)" aria-hidden="true"></span>
      {/if}
    {/if}
    <div class="relative z-10 h-full min-h-0 {trailers.state && !layout.inline ? 'invisible pointer-events-none' : ''}">
      {#if app.view === 'library'}
        {#key `${app.providers.revision}:${libraryProfiles.active.id}`}
          <LibraryPage
            owner={libraryProfiles.enabled ? libraryProfiles.active : undefined}
            {...details} {...season}
            onSeasonLoaded={library.syncSeason}
            refreshLibraryShow={releases.refreshLibraryShow}
            onBrowse={() => void app.navigate('discovery')}
            onSetProgress={progress.setCount}
            continueElsewhere={Boolean(offer)}
          />
        {/key}
      {:else if app.view === 'search'}
        {#key app.providers.revision}
          <SearchPage
            {...details}
            loadSearch={releases.loadSearch}
            loadSeasons={catalog.loadSeasons}
            loadIndex={releases.loadIndex}
            releaseSources={releases.releaseSources}
            providers={preferences.enabled}
          />
        {/key}
      {:else if app.view === 'discovery'}
        {#key `${app.providers.revision}:${libraryProfiles.active.id}`}
          <DiscoveryPage
            {...season}
            archiveEnabled={preferences.archive}
            loadRecommendations={catalog.loadRecommendations}
            loadShow={releases.loadShow}
            libraryEntries={library.entries}
            onDecide={library.setVerdict}
            onOpenLibrary={openLibrary}
            onPlayTrailer={trailers.play}
            onCloseTrailer={trailers.close}
          />
        {/key}
      {:else if app.view === 'schedule'}
        {#key app.providers.revision}
          <SeasonPage {...details} {...season} archiveEnabled={preferences.archive} />
        {/key}
      {:else if app.view === 'titles'}
        {#key app.providers.revision}
          <TitlesPage {...details} loadPopular={catalog.loadPopular} loadSeasons={catalog.loadSeasons} />
        {/key}
      {:else if app.view === 'account'}
        {#key profileRequests}
          <AccountSettingsPage
            appVersion={engine.runtime?.appVersion}
            onCheckForUpdate={updates.check}
            torrentProviders={preferences.providers}
            onTorrentProvidersChange={preferences.setProviders}
            display={preferences.display}
            preferHdr={preferences.preferHdr}
            onHdrChange={preferences.setHdr}
            preferredQuality={preferences.quality}
            preferredSubtitleLanguage={preferences.language}
            libraryEntries={library.entries}
            onQualityChange={preferences.setQuality}
            onSubtitleLanguageChange={preferences.setLanguage}
            onLibraryImport={app.importLibrary}
            openProviders={app.openProviders}
            profiles={libraryProfiles}
            {openProfiles}
            onOpenConsumed={() => (app.openProviders = openProfiles = false)}
          />
        {/key}
      {:else}
        <PlayerPage
          {engine} {episodes} {progress} {layout} {controls} {sharing} {together}
          {library} {presence} {profile} {deviceJoin} {openLibrary}
        />
      {/if}
    </div>

    {#if offer}
      {@const action = presence.asking ? 'Joining the room on' : offer.playing ? 'Playing on' : 'Paused on'}
      {@const join = canJoinRoom(offer)}
      <ContinueBar
        class="absolute inset-x-3 bottom-[calc(var(--chrome-bottom)+0.75rem)] z-30 mx-auto max-w-2xl shadow-2xl"
        eyebrow={`${action} ${offer.device.name}`}
        handoff={join ? 'join' : offer.playing ? 'continue' : 'paused'}
        roomName={offer.roomName}
        title={offer.media.title}
        episode={offer.media.episode}
        imageUrl={offer.media.imageUrl}
        position={offer.position}
        duration={offer.duration}
        actionLabel={join ? 'Join here too' : offer.playing ? 'Continue here' : 'Open paused'}
        busy={presence.asking}
        onContinue={presence.continueHere}
        onDismiss={() => deviceJoin.dismiss(offer.device.id)}
      />
    {/if}
    <TrailerOverlay {controls} {trailers} {layout} />
  </div>
</div>

{#if app.panelOpen}
  <RoomPanel onAddSeries={openLibrary}>
    {#snippet devices()}
      <DevicesPanel {presence} handoff={profile.handoff} />
    {/snippet}
    {#snippet vpn()}<VpnPanel />{/snippet}
  </RoomPanel>
{:else}
  <SocialNotices centered={app.playerVisible} />
{/if}

{#if app.ratingDialog}
  {#key app.ratingDialog}
    <RatingDialog
      {...app.ratingDialog}
      libraryEntries={library.entries}
      loadRecommendations={catalog.loadRecommendations}
      onOpen={app.openRecommendation}
    />
  {/key}
{/if}

{#if app.providerPromptOpen}
  <ProviderPrompt prompt={app.providerPrompt} />
{/if}

{#if updates.status}
  <UpdateStatus
    status={updates.status}
    onAccept={updates.accept}
    onRetry={updates.start}
    onDismiss={() => (updates.status = null)}
  />
{/if}
