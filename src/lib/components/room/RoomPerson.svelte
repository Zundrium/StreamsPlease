<script lang="ts">
  import { Crown, UserRoundCheck, UserRoundPlus } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Spinner } from '$lib/components/ui/spinner';
  import ActionMenu from '$lib/components/social/ActionMenu.svelte';
  import { getTogether } from '$lib/social/context';
  import { friendId } from '$lib/social/codes';
  import type { Participant } from '$lib/room/protocol';

  let { person, selfId, compact = false }: {
    person: Participant;
    selfId: number;
    compact?: boolean;
  } = $props();

  const together = getTogether();
  const { social, room } = together;
  let id = $derived(friendId(person.friendCode));
  let self = $derived(person.id === selfId || (id && id === social.id));
  let pending = $derived(Boolean(social.pending[id]));
  let friend = $derived(social.friend(id));
  let canAdd = $derived(Boolean(!self && id && !pending && !friend && social.id));
  let label = $derived(self ? 'You' : friend ? 'Already friends' : pending ? 'Request pending' : !id ? 'Friend code unavailable' : 'Add friend');
  let status = $derived.by(() => {
    if (person.phase === 'loading') return person.progress === null ? 'Loading' : 'Loading ' + Math.round(person.progress * 100) + '%';
    if (person.phase === 'ready') return room.roomState?.playing ? 'Playing' : 'Ready';
    return { idle: 'Idle', away: 'Away', error: 'Error' }[person.phase];
  });
  let color = $derived(person.phase === 'error' ? 'bg-chart-5' : person.phase === 'ready'
    ? 'bg-chart-2' : person.phase === 'loading' ? 'bg-chart-3' : 'bg-neutral-500');

  function add() {
    if (canAdd && person.friendCode) void together.add(person.friendCode);
  }
</script>

<ActionMenu {label} person onSelect={add} disabled={!canAdd} class={compact ? 'min-w-0 flex-1 rounded-lg hover:bg-white/8' : 'min-w-0 flex-1'}>
  <div class="flex min-w-0 items-center gap-2 {compact ? 'px-2 py-1 text-[11px]' : 'text-sm'}">
    {#if compact}<span class="size-1.5 shrink-0 rounded-full {color}"></span>{/if}
    {#if person.host}<Crown class="size-3.5 shrink-0 text-chart-3" aria-label="Host" />{/if}
    <span class="min-w-0 flex-1 truncate font-medium" title={person.name + (id ? ' · ' + id.slice(0, 8) : '')}>
      {person.name}
      {#if person.host && !compact}<small class="text-(--text)/55">Host</small>{/if}
      {#if self}<small class="opacity-60">You</small>{/if}
    </span>
    {#if compact}<span class="shrink-0 text-white/70">{status}</span>{/if}
    {#if canAdd}
      <Button
        size="icon" variant="ghost" title="Add friend" aria-label={'Add ' + person.name + ' as a friend'}
        class={compact ? 'size-5 bg-transparent text-white/70 hover:bg-white/15 hover:text-white' : 'size-8'}
        onclick={add}
      >
        <UserRoundPlus class={compact ? 'size-3' : 'size-4'} />
      </Button>
    {:else if pending}
      <Spinner class="size-3.5" />
    {:else if friend && !compact}
      <UserRoundCheck class="size-4 shrink-0 text-chart-2" aria-label="Friend" />
    {/if}
  </div>
</ActionMenu>
