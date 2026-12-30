<script lang="ts">
  import { UserRoundPlus } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import FriendAvatar from '$lib/social/components/FriendAvatar.svelte';
  import { getTogether } from '$lib/social/context';
  import { friendId } from '$lib/social/codes';
  import type { Series } from '$lib/social/watching';

  let { series }: { series: Series } = $props();
  const together = getTogether();
  const { social, room } = together;
  let synced = $derived(together.series.markFor(series)?.members ?? []);
</script>

<div>
  <h3 class="line-clamp-2 text-base font-semibold leading-5">{series.title}</h3>
  <p class="mt-2 text-sm leading-relaxed text-(--text)/65">
    {synced.length ? `Synced with ${together.series.names(synced)}. You can only play this series in a room together.` : 'Once a friend accepts, you can both only play this series in a room together.'}
  </p>
</div>

{#if social.friends.length}
  <ul class="flex max-h-72 flex-col gap-1 overflow-y-auto" aria-label="Friends to sync with">
    {#each social.friends as friend (friendId(friend.code))}
      {@const id = friendId(friend.code)}
      {@const status = social.presence[id]}
      <li class="flex min-h-14 items-center gap-3 rounded-2xl p-2">
        <FriendAvatar {friend} online={status === undefined ? undefined : Boolean(status)} />
        <span class="min-w-0 flex-1 truncate text-sm font-medium">{friend.name}</span>
        {#if synced.includes(id)}
          <Button variant="ghost" size="sm" aria-label={'Unsync with ' + friend.name} onclick={() => together.series.unsync(series, id)}>Unsync</Button>
        {:else}
          <Button size="sm" class="gap-1.5" disabled={Boolean(social.pending[id]) || social.connecting || room.role === 'connecting'} aria-label={'Sync with ' + friend.name} onclick={() => void together.series.sync(series, friend)}>
            {#if social.pending[id]}<Spinner class="size-3.5" />Pending{:else}Sync{/if}
          </Button>
        {/if}
      </li>
    {/each}
  </ul>
  <p class="text-xs leading-relaxed text-(--text)/55">Your friend needs to be online to accept. Unsyncing only changes your side.</p>
{:else}
  <p class="text-sm text-(--text)/65">Add a friend to sync this series.</p>
  <Button class="gap-2" onclick={() => (together.panel = 'friends')}><UserRoundPlus class="size-4" />Add friend</Button>
{/if}
