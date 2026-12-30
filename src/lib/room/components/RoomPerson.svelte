<script lang="ts">
  import { Crown, UserRoundPlus } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import ActionMenu from '$lib/social/components/ActionMenu.svelte';
  import { getTogether } from '$lib/social/context';
  import { friendId } from '$lib/social/codes';
  import { participantLabel } from '$lib/room/readiness';
  import type { Participant, RoomRoute } from '$lib/room/protocol';

  let { person, selfId, compact = false, route }: {
    person: Participant;
    selfId: number;
    compact?: boolean;
    route?: RoomRoute;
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
    if (person.phase === 'ready' && room.roomState?.playing) return 'Playing';
    return participantLabel(person, room.roomState?.stage);
  });
  let color = $derived(person.phase === 'error' ? 'bg-chart-5' : person.phase === 'ready'
    ? 'bg-chart-2' : person.phase === 'loading' ? 'bg-chart-3' : 'bg-neutral-500');

  function add() {
    if (canAdd && person.friendCode) void together.add(person.friendCode);
  }
</script>

<ActionMenu {label} person onSelect={add} disabled={!canAdd} class="min-w-0 flex-1">
  <div class="flex min-w-0 items-center gap-2 {compact ? 'text-xs' : 'text-sm'}">
    <span class="flex min-w-0 flex-1 items-center gap-1.5" title={person.name + (id ? ' · ' + id.slice(0, 8) : '')}>
      <span class="truncate font-medium">{person.name}</span>
      {#if self}<small class="shrink-0 text-(--text)/60">You</small>{/if}
      {#if person.host}<Crown class="size-3.5 shrink-0 text-chart-3" aria-label="Host" />{/if}
    </span>
    <span class="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-(--text)/75" title={person.blocking ? 'The room waits for this person' : undefined}>
      {#if route}<span class="text-(--text)/55">{route === 'direct' ? 'Direct' : 'Relayed'} ·</span>{/if}
      {status}<span class="size-1.5 rounded-full {color}" aria-hidden="true"></span>
    </span>
    {#if canAdd}
      <Button size="icon" variant="ghost" title="Add friend" aria-label={'Add ' + person.name + ' as a friend'}
        class="bg-transparent {compact ? 'size-7' : 'size-9'}" onclick={add}>
        <UserRoundPlus class={compact ? 'size-3.5' : 'size-4'} />
      </Button>
    {:else if pending}
      <Spinner class="size-3.5" />
    {/if}
  </div>
</ActionMenu>
