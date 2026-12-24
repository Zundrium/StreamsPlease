<script lang="ts">
  import { untrack } from 'svelte';
  import { AlertCircle, Check, Copy, Users, X } from '@lucide/svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert';
  import { Button } from '$lib/components/ui/button';
  import { Card, CardContent } from '$lib/components/ui/card';
  import { Input } from '$lib/components/ui/input';
  import { InputGroup, InputGroupAddon, InputGroupInput } from '$lib/components/ui/input-group';
  import { Label } from '$lib/components/ui/label';
  import { Spinner } from '$lib/components/ui/spinner';
  import { Switch } from '$lib/components/ui/switch';
  import { Tabs, TabsList, TabsTrigger } from '$lib/components/ui/tabs';
  import { startPolling } from '$lib/async/polling';
  import FriendsPanel from '$lib/components/social/FriendsPanel.svelte';
  import InvitePicker from '$lib/components/social/InvitePicker.svelte';
  import SyncPicker from '$lib/components/social/SyncPicker.svelte';
  import SocialNotices from '$lib/components/social/SocialNotices.svelte';
  import { getTogether } from '$lib/social/context';
  import RoomQueue from '$lib/components/room/RoomQueue.svelte';
  import RoomRoster from '$lib/components/room/RoomRoster.svelte';
  import { MAX_INVITE_LENGTH, MAX_NAME_LENGTH } from '$lib/room/protocol';
  import type { RoomCloseReason } from '$lib/room/protocol';
  import type { EpisodePlaybackRequest } from '$lib/types';

  let { suggestion }: { suggestion: EpisodePlaybackRequest | null } = $props();
  const together = getTogether();
  const { room, social, close: onClose } = together;

  const CLOSE_MESSAGES: Record<RoomCloseReason, string> = {
    ended: 'The host ended the room.',
    removed: 'The host removed you from the room.',
    full: 'The room is full.',
    locked: 'The host locked the room.',
    hostLost: 'The connection to the host was lost. Ask the host for a new invite code.',
    failed: 'The room stopped because of a connection problem. Host or join again.'
  };
  const COPIED_FOR_MS = 2_000;

  let dialog = $state<HTMLDivElement | null>(null);
  let inviteField = $state<HTMLInputElement | null>(null);
  let name = $derived(social.name);
  let invite = $state('');
  let copied = $state(false);
  let notice = $derived(room.error || (room.closeReason ? CLOSE_MESSAGES[room.closeReason] : ''));
  let eyebrow = $derived.by(() => {
    if (together.panel === 'invite') return 'Invite friends';
    if (together.panel === 'sync') return 'Friends';
    if (together.panel === 'friends') return social.code ? 'Online' : room.role === 'connecting' ? 'Connecting' : 'On this device';
    if (room.role === 'host') return `${room.roster.length} in the room`;
    if (room.role === 'guest') return `Hosted by ${room.hostName}`;
    return room.role === 'connecting' ? 'Connecting' : 'Not in a room';
  });

  $effect(() => {
    const previous = document.activeElement;
    dialog?.querySelector<HTMLElement>('input, button')?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  });

  $effect(() => {
    if (!social.code || !together.panel || together.panel === 'room') return;
    if (!social.friends.length) return;
    return startPolling((isActive) => untrack(() => social.refresh(isActive)), social.friends.length <= 8 ? 5_000 : 20_000);
  });

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  });

  function host(): void {
    if (name.trim()) social.rename(name);
    void together.host(true);
  }

  function join(event: SubmitEvent): void {
    event.preventDefault();
    if (name.trim()) social.rename(name);
    void together.join(invite);
  }

  async function copyInvite(): Promise<void> {
    try {
      await navigator.clipboard.writeText(room.invite);
      copied = true;
    } catch {
      inviteField?.focus();
      inviteField?.select();
    }
  }
</script>

<div
  bind:this={dialog}
  class="fixed inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/70 p-2 sm:p-5 backdrop-blur-sm [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}
>
  <Card class="max-h-full w-full min-w-0 max-w-lg gap-0 overflow-y-auto p-0 bg-(--bg-elevated) text-(--text) shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="room-title">
    <div class="flex items-center justify-between border-b border-(--text)/8 px-5 py-4">
      <div>
        <span class="text-[10px] uppercase tracking-[0.16em] text-(--text)/35">{eyebrow}</span>
        <h2 id="room-title" class="font-medium">{together.panel === 'sync' ? 'Sync series' : 'Watch together'}</h2>
      </div>
      <Button variant="ghost" size="icon" class="size-9" aria-label="Close" onclick={onClose}><X class="size-4" /></Button>
    </div>
    {#if together.panel !== 'invite' && together.panel !== 'sync'}
      <Tabs value={together.panel ?? 'room'} onValueChange={(tab) => { if (tab === 'room' || tab === 'friends') together.panel = tab; }} class="px-5 pt-4">
        <TabsList aria-label="Watch together sections" class="w-full">
          <TabsTrigger value="room" class="flex-1">Room</TabsTrigger>
          <TabsTrigger value="friends" class="flex-1">Friends {social.friends.length || ''}</TabsTrigger>
        </TabsList>
      </Tabs>
    {/if}
    <CardContent class="shrink-0 gap-4 p-3 sm:p-5">
      {#if notice}
        <Alert variant="destructive"><AlertCircle class="size-5" /><AlertTitle>{room.closeReason ? 'The room closed' : 'That did not work'}</AlertTitle><AlertDescription>{notice}</AlertDescription></Alert>
      {/if}

      {#if together.panel === 'invite' && together.target}
        <InvitePicker series={together.target} />
      {:else if together.panel === 'sync' && together.target}
        <SyncPicker series={together.target} />
      {:else if together.panel === 'friends'}
        {#if together.target}
          <Button variant="ghost" class="max-w-full" onclick={() => (together.panel = together.picker)}>
            <span class="truncate">Back to {together.target.title}</span>
          </Button>
        {/if}
        <FriendsPanel />
      {:else if room.role === 'solo'}
        <div class="flex flex-col gap-1.5">
          <Label for="room-name">Your name</Label>
          <Input id="room-name" bind:value={name} maxlength={MAX_NAME_LENGTH} placeholder="Guest" autocomplete="off" />
        </div>
        <Button disabled={social.connecting || !name.trim()} onclick={host}>Host a room</Button>
      {:else if room.role === 'connecting'}
        <div class="flex items-center gap-3 text-sm" role="status" aria-live="polite">
          <Spinner class="size-5" />
          Connecting
        </div>
        <Button variant="ghost" onclick={() => void together.leave()}>Cancel</Button>
      {:else if room.role === 'host'}
        <div class="flex flex-col gap-1.5">
          <Label for="room-code">Invite code</Label>
          <InputGroup>
            <InputGroupInput id="room-code" bind:ref={inviteField} value={room.invite} readonly spellcheck={false} onfocus={(event) => event.currentTarget.select()} />
            <InputGroupAddon align="inline-end">
              <Button variant="ghost" size="sm" onclick={() => void copyInvite()}>
                {#if copied}<Check />Copied{:else}<Copy />Copy{/if}
              </Button>
            </InputGroupAddon>
          </InputGroup>
          <span class="sr-only" role="status" aria-live="polite">{copied ? 'Invite code copied' : ''}</span>
        </div>
        {#if !room.idleHost}
          <Button variant="ghost" class="gap-2" disabled={room.locked || Boolean(together.waiting)} onclick={() => (together.panel = 'friends')}>
            <Users class="size-4" /> Invite friends
          </Button>
        {/if}
        <RoomRoster participants={room.roster} routes={room.routes} selfId={0} onRemove={room.remove} />
        {#if together.canQueue}<RoomQueue {suggestion} />{/if}
        {#if together.waiting}
          <p role="status" class="flex items-center gap-2 text-sm text-(--text)/65"><Spinner class="size-4" />Waiting for friends to join · {together.waiting}</p>
        {:else if together.canShareEpisode}
          <Button onclick={() => together.shareEpisode()}>Share episode</Button>
        {:else if room.roster.length === 1}
          <p class="text-sm text-(--text)/50">{room.locked ? 'Unlock your room to let people join.' : social.friends.length ? 'Friends can join and sync to your current episode. Other guests need your invite code.' : 'Send the invite code to a friend.'}</p>
        {/if}
        <label class="flex items-center justify-between gap-3 text-sm">
          <span>
            Lock room
            <small class="block text-(--text)/45">Nobody new can join while the room is locked.</small>
          </span>
          <Switch checked={room.locked} aria-label="Lock room" onCheckedChange={(locked) => void room.setLocked(locked)} />
        </label>
        <div class="grid grid-cols-2 gap-2">
          {#if room.idleHost}
            <Button variant="ghost" class="gap-2" disabled={room.locked || Boolean(together.waiting)} onclick={() => (together.panel = 'friends')}>
              <Users class="size-4" /> Invite friends
            </Button>
          {:else}
            <Button variant="ghost" disabled={!room.roomState?.media} onclick={room.stop}>Stop for everyone</Button>
          {/if}
          <Button variant="ghost" onclick={() => void together.leave()}>End room</Button>
        </div>
      {:else}
        {#if room.link === 'reconnecting'}
          <p class="flex items-center gap-3 text-sm text-(--text)/60" role="status" aria-live="polite"><Spinner class="size-4" />Reconnecting to the host</p>
        {/if}
        <RoomRoster participants={room.roster} routes={room.routes} selfId={room.selfId} />
        <RoomQueue {suggestion} />
        <Button variant="ghost" onclick={() => void together.leave()}>Leave room</Button>
      {/if}
      {#if together.panel === 'room' && (room.role === 'solo' || room.idleHost)}
        <form class="flex flex-col gap-1.5" onsubmit={join}>
          <Label for="room-invite">Join with a code</Label>
          <div class="flex gap-2">
            <Input id="room-invite" bind:value={invite} maxlength={MAX_INVITE_LENGTH} placeholder="sproom2:…" autocomplete="off" spellcheck={false} aria-describedby="room-join-notice" />
            <Button type="submit" variant="ghost" disabled={!invite.trim() || !name.trim() || social.connecting}>Join</Button>
          </div>
          <p id="room-join-notice" class="mt-1 text-xs leading-relaxed text-(--text)/50">
            The host chooses what plays. StreamsPlease downloads it over BitTorrent and seeds it like any other episode. The host can see your IP address. Room members can see your friend code.
          </p>
        </form>
      {/if}
    </CardContent>
    <SocialNotices />
  </Card>
</div>
