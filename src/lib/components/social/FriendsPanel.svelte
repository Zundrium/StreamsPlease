<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Check, Copy, LogIn, MonitorPlay, Radio, UserRoundMinus, UserRoundPlus, Users } from '@lucide/svelte';
  import SectionHeader from '$lib/components/shared/SectionHeader.svelte';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Spinner } from '$lib/components/ui/spinner';
  import FriendAvatar from '$lib/components/social/FriendAvatar.svelte';
  import { getTogether } from '$lib/social/context';
  import { friendId } from '$lib/social/codes';
  import { MAX_INVITE_LENGTH, MAX_PARTICIPANTS } from '$lib/room/protocol';

  const together = getTogether();
  const { social, room } = together;
  let input = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let copied = $state(false);
  let removing = $state('');
  let joining = $state('');
  let adding = $state(false);
  let online = $derived(Boolean(social.code));
  let inRoom = $derived(room.role === 'host' || room.role === 'guest');
  let connecting = $derived(social.connecting || room.role === 'connecting');
  let showForm = $derived(adding || !social.friends.length);

  onDestroy(() => { joining = ''; });

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 2_000);
    return () => clearTimeout(timer);
  });

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(social.code);
      copied = true;
    } catch {
      field?.focus();
      field?.select();
    }
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    const code = input.trim();
    if (!code) return;
    void together.add(code).then((added) => {
      if (added && input.trim() === code) {
        input = '';
        adding = false;
      }
    });
  }
</script>

{#if social.profileError}
  <p role="alert" class="text-sm text-chart-5">{social.profileError}</p>
  <Button variant="ghost" onclick={() => void together.init()}>Retry</Button>
{:else if !social.id}
  <span class="flex items-center gap-2 text-sm"><Spinner class="size-4" /> Opening friends…</span>
{:else}
  <div class="flex flex-col gap-3 rounded-2xl bg-(--text)/5 p-4">
    <div class="flex items-center gap-3">
      <span class="hidden size-9 shrink-0 place-items-center rounded-full bg-(--text)/8 min-[25rem]:grid {online ? 'text-chart-2' : 'text-(--text)/50'}">
        <Radio class="size-4.5" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">{social.name}</p>
        <p class="mt-0.5 text-xs text-(--text)/60">
          {connecting ? 'Connecting…' : !online ? 'Offline' : room.locked ? 'Room locked' : room.role === 'host' ? 'Room open to friends' : 'Available for invites'}
        </p>
      </div>
      {#if !online}
        <Button size="sm" disabled={connecting || inRoom} onclick={() => void together.goOnline()}>
          {#if connecting}<Spinner class="mr-2 size-3.5" />{/if}Go online
        </Button>
      {:else if !inRoom || room.idleHost}
        <Button variant="ghost" size="sm" onclick={() => void together.leave()}>Go offline</Button>
      {/if}
    </div>
    {#if !online}
      <p class="text-xs leading-relaxed text-(--text)/58">
        {social.friends.length ? 'Go online to let friends join and sync to your current episode.' : 'Go online to exchange friend codes. Your room opens when you add your first friend.'}
        People you connect with can see your IP address.
      </p>
    {:else}
      <div class="flex gap-2 max-sm:flex-col sm:items-center">
        <Input bind:ref={field} class="min-w-0 sm:flex-1 font-mono text-xs" value={social.code} readonly aria-label="Your friend code" onfocus={(event) => event.currentTarget.select()} />
        <Button variant="ghost" size="sm" class="gap-1.5" onclick={copyCode}>
          {#if copied}<Check class="size-3.5" />Copied{:else}<Copy class="size-3.5" />Copy friend code{/if}
        </Button>
      </div>
      <p class="text-xs leading-relaxed text-(--text)/55">
        {social.shareActivity ? 'Friends can see what you’re watching.' : 'Your activity is hidden in the friends list.'}
        {#if room.role === 'host' && !room.locked}
          Friends who join sync to your current episode. Lock your room to prevent new joins.
        {/if}
      </p>
    {/if}
  </div>

  <SectionHeader id="friends-list-title" title="Your friends" heading="h3" class="-mx-5">
    {#if social.friends.length}
      <Button variant="ghost" size="sm" class="gap-1.5 bg-white/10 text-white hover:bg-white/20 hover:text-white"
        aria-label={adding ? 'Cancel' : 'Add friend'} aria-expanded={adding} onclick={() => (adding = !adding)}>
        <UserRoundPlus class="size-3.5" /><span class="hidden sm:inline">{adding ? 'Cancel' : 'Add friend'}</span>
      </Button>
    {/if}
  </SectionHeader>
  {#if showForm}
    <form class="flex flex-col gap-2" onsubmit={add}>
      <Label for="friend-code">Add by friend code</Label>
      <div class="flex items-center gap-2">
        <Input id="friend-code" class="min-w-0 flex-1" bind:value={input} placeholder="spfriend1:…" maxlength={MAX_INVITE_LENGTH} autocomplete="off" spellcheck={false} />
        <Button type="submit" disabled={!input.trim() || connecting || Boolean(social.pending[friendId(input.trim())])}>
          {social.pending[friendId(input.trim())] ? 'Pending' : online ? 'Send request' : 'Go online & send'}
        </Button>
      </div>
      <small class="text-xs text-(--text)/55">Both people need to be online. You can also right-click a name in a room.</small>
    </form>
  {/if}
  {#if !social.friends.length}
    <div class="flex flex-col items-center gap-2 py-5 text-center text-sm text-(--text)/50">
      <Users class="size-6" />
      Your friends will appear here.
    </div>
  {:else}
    <ul class="flex flex-col gap-1 sm:max-h-72 sm:overflow-y-auto {joining ? 'min-h-28' : 'min-h-14'}" aria-label="Your friends">
      {#each social.friends as friend (friendId(friend.code))}
        {@const id = friendId(friend.code)}
        {@const status = social.presence[id]}
        {@const watching = status?.watching}
        {@const joined = together.members.includes(id)}
        {@const joinCode = !joined && room.role !== 'guest' && status?.rejoin}
        {@const busy = connecting || together.opening || Boolean(social.pending[id]) || Boolean(together.waiting)}
        {@const disabled = busy || room.locked || room.roster.length >= MAX_PARTICIPANTS}
        <li class="flex min-h-14 flex-wrap items-center gap-2 rounded-2xl p-2 hover:bg-(--text)/4">
          <FriendAvatar {friend} online={status === undefined ? undefined : Boolean(status)} />
          <span class="min-w-0 flex-1 max-sm:basis-[calc(100%-3rem)]">
            <span class="block truncate text-sm font-medium" title={friend.name + ' · ' + id.slice(0, 8)}>{friend.name}</span>
            <span class="block text-xs text-(--text)/58" class:truncate={removing !== id}>
              {#if removing === id}{room.automatic && social.friends.length === 1 ? 'Remove friend and close your room?' : 'Remove friend and shared badges?'}
              {:else if joined}In your room
              {:else if watching}Watching {watching.title}{watching.episode ? ' · E' + watching.episode : ''}
              {:else if joinCode}Room open
              {:else if status}Available
              {:else if status === null}Unavailable
              {:else if online}Checking availability…
              {:else}Go online to see activity{/if}
            </span>
          </span>
          {#if removing === id}
            <Button variant="destructive" size="sm" onclick={() => void together.remove(friend)}>Remove</Button>
            <Button variant="ghost" size="sm" onclick={() => (removing = '')}>Cancel</Button>
          {:else}
            {#if joinCode}
              <Button size="sm" class="gap-1.5" disabled={busy} aria-expanded={joining === id} aria-label={'Join ' + friend.name} onclick={() => { removing = ''; joining = joining === id ? '' : id; }}>
                <LogIn class="size-4" />Join
              </Button>
            {/if}
            {#if !joined && room.role !== 'guest'}
              <Button variant="ghost" size="sm" class="gap-1.5" {disabled} aria-label={'Invite ' + friend.name} onclick={() => void together.sendInvites([friend])}>
                <MonitorPlay class="size-4" />{social.pending[id] ? 'Pending' : 'Invite'}
              </Button>
            {/if}
            <Button size="icon" variant="ghost" class="size-8 bg-transparent max-sm:ml-auto" disabled={Boolean(social.pending[id])} aria-label={'Remove friend ' + friend.name} onclick={() => { joining = ''; removing = id; }}>
              <UserRoundMinus class="size-4" />
            </Button>
          {/if}
        </li>
        {#if joinCode && joining === id}
          <li class="rounded-2xl bg-(--text)/5 p-3 text-xs" {@attach (element) => element.scrollIntoView({ block: 'nearest' })}>
            <p class="leading-relaxed text-(--text)/65">Join {friend.name}’s room? {room.role === 'host' && !room.idleHost ? 'This ends your room. ' : ''}The host controls playback and can see your IP. Episodes download and seed over BitTorrent.</p>
            <div class="mt-2 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onclick={() => (joining = '')}>Cancel</Button>
              <Button size="sm" disabled={busy} onclick={() => void together.joinFriend(friend, () => joining === id)}>
                {#if together.opening}<Spinner class="mr-2 size-3.5" />{/if}Join room
              </Button>
            </div>
          </li>
        {/if}
      {/each}
    </ul>
    {#if !joining}
      <p class="text-xs leading-relaxed text-(--text)/52">
        {#if room.role === 'guest'}Only the host can invite more people to this room.
        {:else if room.locked}Unlock the room to invite friends.
        {:else if room.role === 'solo' || room.idleHost}Invite a friend to your current episode or use the Watch together button on a poster.
        {:else}Use the Watch together button on a poster to choose a series for your room.{/if}
      </p>
    {/if}
  {/if}
{/if}
