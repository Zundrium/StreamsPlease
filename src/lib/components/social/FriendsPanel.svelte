<script lang="ts">
  import { Check, Copy, LogIn, MonitorPlay, Radio, UserRoundMinus, UserRoundPlus, Users } from '@lucide/svelte';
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
  let rejoining = $state('');
  let adding = $state(false);
  let online = $derived(Boolean(social.code));
  let inRoom = $derived(room.role === 'host' || room.role === 'guest');
  let showForm = $derived(adding || !social.friends.length);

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
    void social.send(code, { type: 'add' }).then((added) => {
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
      <span class="grid size-9 shrink-0 place-items-center rounded-full bg-(--text)/8 {online ? 'text-chart-2' : 'text-(--text)/50'}">
        <Radio class="size-4.5" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">{social.name}</p>
        <p class="mt-0.5 text-xs text-(--text)/60">{online ? 'Available for invites' : 'Offline'}</p>
      </div>
      {#if !online}
        <Button size="sm" disabled={social.connecting || room.role === 'connecting'} onclick={() => void social.goOnline()}>
          {#if social.connecting}<Spinner class="mr-2 size-3.5" />{/if}Go online
        </Button>
      {:else if !inRoom}
        <Button variant="ghost" size="sm" onclick={() => void together.leave()}>Go offline</Button>
      {/if}
    </div>
    {#if !online}
      <p class="text-xs leading-relaxed text-(--text)/58">
        Going online opens a private friends room for this session. Friends can see you’re available. People you connect with can see your IP address.
      </p>
    {:else}
      <div class="flex items-center gap-2">
        <Input bind:ref={field} class="min-w-0 flex-1 font-mono text-xs" value={social.code} readonly aria-label="Your friend code" onfocus={(event) => event.currentTarget.select()} />
        <Button variant="ghost" size="sm" class="gap-1.5" onclick={copyCode}>
          {#if copied}<Check class="size-3.5" />Copied{:else}<Copy class="size-3.5" />Copy friend code{/if}
        </Button>
      </div>
      <p class="text-xs leading-relaxed text-(--text)/55">
        {social.shareActivity ? 'Friends can see the series and episode you’re watching.' : 'Your viewing activity is private.'}
        {inRoom ? ' You’ll go offline when you leave this room.' : ''}
      </p>
    {/if}
  </div>

  <div class="flex items-center justify-between gap-2">
    <h3 class="text-sm font-medium">Your friends</h3>
    {#if social.friends.length}
      <Button variant="ghost" size="sm" class="gap-1.5" aria-expanded={adding} onclick={() => (adding = !adding)}>
        <UserRoundPlus class="size-3.5" />{adding ? 'Cancel' : 'Add friend'}
      </Button>
    {/if}
  </div>
  {#if showForm}
    <form class="flex flex-col gap-2" onsubmit={add}>
      <Label for="friend-code">Add by friend code</Label>
      <div class="flex items-center gap-2">
        <Input id="friend-code" class="min-w-0 flex-1" bind:value={input} placeholder="spfriend1:…" maxlength={MAX_INVITE_LENGTH} autocomplete="off" spellcheck={false} />
        <Button type="submit" disabled={!input.trim() || social.connecting || Boolean(social.pending[friendId(input.trim())])}>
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
    <ul class="flex max-h-72 flex-col gap-1 overflow-y-auto" aria-label="Your friends">
      {#each social.friends as friend (friendId(friend.code))}
        {@const id = friendId(friend.code)}
        {@const status = social.presence[id]}
        {@const watching = status?.watching}
        {@const rejoin = !inRoom && status?.rejoin}
        {@const joined = together.members.includes(id)}
        {@const disabled = joined || room.role === 'guest' || room.role === 'connecting' || room.locked || room.roster.length >= MAX_PARTICIPANTS || together.opening || social.connecting || Boolean(social.pending[id]) || Boolean(together.waiting)}
        <li class="flex min-h-14 items-center gap-3 rounded-2xl p-2 hover:bg-(--text)/4">
          <FriendAvatar {friend} online={status === undefined ? undefined : Boolean(status)} />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium" title={friend.name + ' · ' + id.slice(0, 8)}>{friend.name}</span>
            <span class="block truncate text-xs text-(--text)/58">
              {#if removing === id}Remove friend and shared badges?
              {:else if joined}In your room
              {:else if watching}Watching {watching.title}{watching.episode ? ' · E' + watching.episode : ''}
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
            {#if rejoin}
              <Button variant="ghost" size="sm" class="gap-1.5" {disabled} aria-label={'Rejoin ' + friend.name} onclick={() => (rejoining = rejoining === id ? '' : id)}>
                <LogIn class="size-4" />Rejoin
              </Button>
            {:else if !joined && room.role !== 'guest'}
              <Button variant="ghost" size="sm" class="gap-1.5" {disabled} aria-label={'Invite ' + friend.name} onclick={() => void together.sendInvites([friend])}>
                <MonitorPlay class="size-4" />{social.pending[id] ? 'Pending' : 'Invite'}
              </Button>
            {/if}
            <Button size="icon" variant="ghost" class="size-8 bg-transparent" disabled={Boolean(social.pending[id])} aria-label={'Remove friend ' + friend.name} onclick={() => { rejoining = ''; removing = id; }}>
              <UserRoundMinus class="size-4" />
            </Button>
          {/if}
        </li>
        {#if rejoin && rejoining === id}
          <li class="rounded-2xl bg-(--text)/5 p-3 text-xs">
            <p class="leading-relaxed text-(--text)/65">Rejoin {friend.name}’s room? The host controls playback and can see your IP. Episodes download and seed over BitTorrent.</p>
            <div class="mt-2 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onclick={() => (rejoining = '')}>Cancel</Button>
              <Button size="sm" {disabled} onclick={() => void together.join(rejoin, null)}>Join room</Button>
            </div>
          </li>
        {/if}
      {/each}
    </ul>
    <p class="text-xs leading-relaxed text-(--text)/52">
      {#if room.role === 'guest'}Only the host can invite more people to this room.
      {:else if room.locked}Unlock the room to invite friends.
      {:else if room.role === 'solo'}Inviting opens a room and shares your current episode. Right-click a poster to choose a series first.
      {:else}Right-click a poster to choose a series for your room.{/if}
    </p>
  {/if}
{/if}
