<script lang="ts">
  import { Check, Copy, UserRoundPlus } from '@lucide/svelte';
  import FriendAvatar from '$lib/social/components/FriendAvatar.svelte';
  import { Button } from '$lib/ui/button';
  import { MAX_PARTICIPANTS } from '$lib/room/protocol';
  import { friendId } from '$lib/social/codes';
  import { getTogether } from '$lib/social/context';

  const COPIED_FOR_MS = 2_000;
  const together = getTogether();
  const { room, social } = together;
  let field = $state<HTMLInputElement | null>(null);
  let copied = $state(false);
  const full = $derived(room.roster.length >= MAX_PARTICIPANTS);

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  });

  async function copyInvite(): Promise<void> {
    together.shareCode();
    try {
      await navigator.clipboard.writeText(room.invite);
      copied = true;
    } catch {
      field?.focus();
      field?.select();
    }
  }
</script>

{#if room.locked}
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-sm text-(--text)/75">Your room is locked. Nobody new can join.</p>
    <Button size="sm" onclick={() => void room.setLocked(false)}>Unlock room</Button>
  </div>
{:else if !room.invite}
  <p class="text-sm text-(--text)/70" role="status">This room is available nearby. An invite code will appear when you’re online.</p>
{:else}
  <div class="flex flex-col gap-2.5">
    <div class="flex items-center gap-2 rounded-full bg-(--text)/10 p-1.5 pl-5 focus-within:bg-(--text)/14">
      <input bind:this={field} value={room.invite} readonly spellcheck={false} aria-label="Invite code"
        class="min-w-0 flex-1 truncate bg-transparent font-mono text-sm outline-none"
        onfocus={(event) => event.currentTarget.select()} oncopy={() => together.shareCode()} />
      <Button class="gap-2" onclick={() => void copyInvite()}>
        {#if copied}<Check class="size-4" />Copied{:else}<Copy class="size-4" />Copy code{/if}
      </Button>
    </div>
    <span class="sr-only" role="status" aria-live="polite">{copied ? 'Invite code copied' : ''}</span>
    <p class="text-xs leading-relaxed text-(--text)/65">Anyone with this code can join and watch what you play. They can see your IP address.</p>
  </div>
{/if}

<section class="flex flex-col gap-1" aria-label="Invite friends">
  <div class="flex items-center justify-between gap-3">
    <h3 class="text-sm font-semibold">Friends</h3>
    <Button variant="ghost" size="sm" class="gap-1.5 bg-transparent" onclick={() => (together.panel = 'friends')}><UserRoundPlus class="size-4" />Add friend</Button>
  </div>
  {#if social.friends.length}
    <ul class="flex flex-col">
      {#each social.friends as friend (friendId(friend.code))}
        {@const id = friendId(friend.code)}
        {@const status = social.presence[id]}
        {@const joined = together.members.includes(id)}
        <li class="flex min-h-13 items-center gap-3">
          <FriendAvatar {friend} online={status === undefined ? undefined : Boolean(status)} />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{friend.name}</span>
            <span class="block truncate text-xs text-(--text)/65">
              {joined ? 'In your room' : status?.watching ? `Watching ${status.watching.title}` : status ? 'Online' : status === null ? 'Offline' : 'Checking…'}
            </span>
          </span>
          {#if !joined}
            <Button variant="ghost" size="sm" class="bg-(--text)/10 text-(--text) hover:bg-(--text)/20" aria-label={'Invite ' + friend.name}
              disabled={room.locked || full || social.connecting || together.opening || Boolean(together.waiting) || Boolean(social.pending[id])}
              onclick={() => void together.sendInvites([friend])}>{social.pending[id] ? 'Invited' : 'Invite'}</Button>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-sm text-(--text)/65">Add a friend to invite them without a code.</p>
  {/if}
</section>
