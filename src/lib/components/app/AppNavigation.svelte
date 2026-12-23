<script lang="ts">
  import { BookOpen, CalendarDays, CircleUserRound, MonitorPlay, Search, Sparkles, Users } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Tabs, TabsList, TabsTrigger } from '$lib/components/ui/tabs';
  import TransferSpeeds from '$lib/components/app/TransferSpeeds.svelte';
  import WindowControls from '$lib/components/app/WindowControls.svelte';
  import logoUrl from '$lib/assets/logo.png';
  import { isDesktop } from '$lib/backend';
  import type { AppView } from '$lib/types';

  let { activeView, onNavigate, roomActive, roomParticipants, online, onOpenRoom }: {
    activeView: AppView;
    onNavigate: (view: AppView) => void;
    roomActive: boolean;
    online: boolean;
    roomParticipants: number;
    onOpenRoom: () => void;
  } = $props();

  const views = [
    { id: 'player', label: 'Player', icon: MonitorPlay },
    { id: 'library', label: 'Library', icon: BookOpen },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'discovery', label: 'Discovery', icon: Sparkles },
    { id: 'subsplease', label: 'AniList', icon: CalendarDays }
  ] as const;
</script>

<header class="flex min-w-0 items-stretch gap-1 border-b border-(--text)/8 bg-(--bg) px-2 xl:gap-4 xl:px-4" data-tauri-drag-region>
  <div class="flex shrink-0 items-center px-1 sm:px-2" data-tauri-drag-region>
    <span class="pointer-events-none flex select-none items-center gap-2.5">
      <img src={logoUrl} alt="StreamsPlease" width="192" height="125" class="h-8 w-auto" draggable="false" />
      <span class={isDesktop() ? 'hidden xl:block' : 'hidden min-[22rem]:block'}><TransferSpeeds /></span>
    </span>
  </div>
  <Tabs value={activeView} onValueChange={(value) => onNavigate(value as AppView)} class="main-navigation h-full min-w-0">
    <TabsList class="h-full gap-0 rounded-none bg-transparent p-0" aria-label="Main navigation">
      {#each views as view (view.id)}
        <TabsTrigger value={view.id} aria-label={view.label}
          class="h-full gap-2 rounded-none border-b-2 border-transparent px-2.5 py-0 shadow-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chart-1 data-[state=active]:border-(--text) data-[state=active]:bg-(--text)/4 data-[state=active]:shadow-none lg:px-4 xl:px-5">
          <view.icon class="size-4" /><span class="hidden min-[55rem]:inline">{view.label}</span>
        </TabsTrigger>
      {/each}
    </TabsList>
  </Tabs>
  <div class="min-w-0 flex-1" data-tauri-drag-region></div>
  <Button variant="ghost"
    class={`my-auto shrink-0 gap-2 px-3 ${roomActive || online ? 'bg-(--text)/10 text-(--text)' : ''}`}
    aria-label={roomParticipants ? `Watch together, ${roomParticipants} in the room` : online ? 'Watch together, Friends' : 'Watch together'} aria-haspopup="dialog"
    title={online ? 'Watch together · Online for invites' : 'Watch together and friends'} onclick={onOpenRoom}>
    <span class="relative">
      <Users class="size-5" />
      {#if online}<span class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-chart-2"></span>{/if}
    </span>
    {#if roomParticipants}
      <span class="text-sm tabular-nums">{roomParticipants}</span>
    {:else}
      <span class="hidden text-sm xl:inline">{online ? 'Friends' : 'Watch together'}</span>
    {/if}
  </Button>
  <Button variant="ghost" size="icon"
    class={`my-auto shrink-0 ${activeView === 'account' ? 'bg-(--text)/10 text-(--text)' : ''}`}
    aria-label="Account settings" aria-current={activeView === 'account' ? 'page' : undefined}
    onclick={() => onNavigate('account')}><CircleUserRound class="size-5" /></Button>
  {#if isDesktop()}<WindowControls />{/if}
</header>
