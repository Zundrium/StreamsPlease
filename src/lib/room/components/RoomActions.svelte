<script lang="ts">
  import { Lock, LockOpen, LogOut } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { getTogether } from '$lib/social/context';

  const together = getTogether();
  const { room } = together;
  const quiet = 'flex-1 gap-1.5 bg-(--text)/10 text-(--text) hover:bg-(--text)/20';
</script>

{#if room.role === 'host'}
  <Button variant="ghost" size="sm" class={quiet} aria-pressed={room.locked} title={room.locked ? 'Let people join again' : 'Nobody new can join a locked room'} onclick={() => void room.setLocked(!room.locked)}>
    {#if room.locked}<Lock class="size-3.5" />Unlock{:else}<LockOpen class="size-3.5" />Lock{/if}
  </Button>
  <Button variant="ghost" size="sm" class={quiet} onclick={() => void together.endRoom()}><LogOut class="size-3.5" />End room</Button>
{:else if room.role === 'guest'}
  <Button variant="ghost" size="sm" class={quiet} onclick={() => void together.leave()}><LogOut class="size-3.5" />Leave room</Button>
{/if}
