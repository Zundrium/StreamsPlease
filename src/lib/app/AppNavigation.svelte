<script lang="ts">
  import { BookOpen, CalendarDays, CircleUserRound, Clapperboard, DoorOpen, MonitorPlay, MonitorSmartphone, Search, ShieldCheck, Sparkles, Users } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Tabs, TabsList, TabsTrigger } from '$lib/ui/tabs';
  import ProfileMenu from '$lib/app/ProfileMenu.svelte';
  import TransferSpeeds from '$lib/app/TransferSpeeds.svelte';
  import WindowControls from '$lib/app/WindowControls.svelte';
  import logoUrl from '$lib/assets/logo.png';
  import { isDesktop } from '$lib/backend/invoke';
  import type { ProfileChoices } from '$lib/library/profile-types';
  import type { VpnStore } from '$lib/vpn/store.svelte';
  import type { AppView } from '$lib/app/navigation';

  let { activeView, onNavigate, overVideo, visible, fullscreen, roomPeople, online, devicesOnline, vpn, profiles, onManageProfiles, onOpenDevices, onOpenVpn, onOpenRoom, onOpenFriends }: {
    activeView: AppView;
    onNavigate: (view: AppView) => void;
    overVideo: boolean;
    visible: boolean;
    fullscreen: boolean;
    roomPeople: number;
    online: boolean;
    devicesOnline: number;
    vpn: VpnStore;
    profiles: ProfileChoices;
    onManageProfiles: () => void;
    onOpenDevices: () => void;
    onOpenVpn: () => void;
    onOpenRoom: () => void;
    onOpenFriends: () => void;
  } = $props();

  const dragRegion = $derived(fullscreen ? undefined : '');
  const windowButtons = $derived(isDesktop() && !fullscreen);
  const speedsClass = $derived.by(() => {
    if (isDesktop()) return 'hidden xl:block';
    return profiles.enabled ? 'hidden min-[28rem]:block [@media(width<42rem)_and_(height<=30rem)]:hidden' : 'hidden min-[24rem]:block';
  });
  const vpnDot = $derived.by(() => {
    if (vpn.switching) return 'bg-amber-400';
    if (vpn.status?.connection === 'connected') return 'bg-chart-2';
    if (vpn.status?.connection === 'blocked' || vpn.status?.error) return 'bg-red-500';
    return vpn.status?.connection === 'connecting' ? 'bg-amber-400' : '';
  });
  const views = [
    { id: 'player', label: 'Player', icon: MonitorPlay },
    { id: 'library', label: 'Library', icon: BookOpen },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'discovery', label: 'Discovery', icon: Sparkles },
    { id: 'schedule', label: 'AniList', icon: CalendarDays },
    { id: 'titles', label: 'Cinemeta', icon: Clapperboard }
  ] as const;
</script>

<header
  class="app-bar player-chrome flex min-w-0 items-center gap-1 px-2 transition-opacity duration-300 max-[23rem]:px-1 xl:gap-4 xl:px-4 {overVideo ? 'text-white' : 'bg-(--bg)'} {visible ? '' : 'pointer-events-none opacity-0'}"
  data-tauri-drag-region={dragRegion}
>
  <div class="flex shrink-0 items-center px-1 sm:px-2 {windowButtons ? 'max-[30rem]:hidden [@media(width<48rem)_and_(height<=30rem)]:hidden' : ''}" data-tauri-drag-region={dragRegion}>
    <span class="pointer-events-none flex select-none items-center gap-2.5">
      <img src={logoUrl} alt="StreamsPlease" width="192" height="125" class="h-8 w-auto" draggable="false" />
      <span class={speedsClass}><TransferSpeeds {visible} /></span>
    </span>
  </div>
  <Tabs value={activeView} onValueChange={(value) => onNavigate(value as AppView)} class="main-navigation @container min-w-0 flex-1" data-tauri-drag-region={dragRegion}>
    <TabsList class="h-full gap-1 rounded-none bg-transparent p-0" aria-label="Main navigation">
      {#each views as view (view.id)}
        <TabsTrigger value={view.id} aria-label={view.label}
          class="h-10 gap-2 rounded-full px-1.5 py-0 shadow-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chart-1 data-[state=active]:bg-(--text)/10 data-[state=active]:shadow-none @min-[14rem]:px-2.5 @min-[43rem]:px-4">
          <view.icon class="size-4" /><span class="hidden @min-[38rem]:inline">{view.label}</span>
        </TabsTrigger>
      {/each}
    </TabsList>
  </Tabs>
  <div class="ml-auto flex shrink-0 items-center min-[26rem]:gap-1 [&_button]:transition-colors {windowButtons ? 'max-[25rem]:[&_button]:size-9 max-[22rem]:[&_button]:size-7.5 [@media(35rem<=width<38rem)_and_(height<=30rem)]:[&_button]:size-8' : ''}">
    <Button variant="ghost" size="icon" class="shrink-0 bg-transparent" aria-label="VPN" aria-haspopup="dialog" aria-describedby="vpn-status"
      title={`VPN · ${vpn.label}`} onclick={onOpenVpn}>
      <span class="relative">
        <ShieldCheck class="size-5" />
        {#if vpnDot}<span class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full {vpnDot}"></span>{/if}
        <span class="sr-only" id="vpn-status">{vpn.label}</span>
      </span>
    </Button>
    <Button variant="ghost" size="icon" class="bg-transparent" aria-label="My devices" aria-haspopup="dialog" aria-describedby={devicesOnline ? 'devices-online' : undefined}
      title={devicesOnline ? `My devices · ${devicesOnline} online` : 'My devices'} onclick={onOpenDevices}>
      <span class="relative">
        <MonitorSmartphone class="size-5" />
        {#if devicesOnline}
          <span class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-chart-2"></span>
          <span class="sr-only" id="devices-online">{devicesOnline} online</span>
        {/if}
      </span>
    </Button>
    <Button variant="ghost" class="shrink-0 gap-1.5 bg-transparent px-2.5" title="Room" aria-haspopup="dialog"
      aria-label={roomPeople ? `Room, ${roomPeople} ${roomPeople === 1 ? 'person' : 'people'}` : 'Room'} onclick={onOpenRoom}>
      <DoorOpen class="size-5" />{#if roomPeople}<span class="text-sm tabular-nums {windowButtons ? 'max-[25rem]:hidden' : 'max-[24rem]:hidden'} [@media(35rem<=width<38rem)_and_(height<=30rem)]:hidden">{roomPeople}</span>{/if}
    </Button>
    <Button variant="ghost" size="icon" class="shrink-0 bg-transparent" aria-label={online ? 'Friends, online' : 'Friends'}
      aria-haspopup="dialog" title="Friends" onclick={onOpenFriends}>
      <span class="relative">
        <Users class="size-5" />
        {#if online}<span class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-chart-2"></span>{/if}
      </span>
    </Button>
    <Button variant="ghost" size="icon" class="shrink-0 {activeView === 'account' ? 'bg-(--text)/10 text-(--text)' : 'bg-transparent'}"
      aria-label="Account settings" title="Account settings" aria-current={activeView === 'account' ? 'page' : undefined}
      onclick={() => onNavigate('account')}><CircleUserRound class="size-5" /></Button>
    {#if profiles.enabled}<ProfileMenu {profiles} onManage={onManageProfiles} />{/if}
  </div>
  {#if windowButtons}<WindowControls />{/if}
</header>
