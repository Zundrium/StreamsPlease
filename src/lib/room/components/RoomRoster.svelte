<script lang="ts">
  import { UserMinus } from '@lucide/svelte';
  import RoomPerson from '$lib/room/components/RoomPerson.svelte';
  import { Button } from '$lib/ui/button';
  import type { Participant, RoomRoute } from '$lib/room/protocol';

  let {
    participants,
    routes,
    selfId,
    compact = false,
    onRemove,
    class: className = ''
  }: {
    participants: Participant[];
    routes: Record<number, RoomRoute>;
    selfId: number;
    compact?: boolean;
    onRemove?: (id: number) => void | Promise<void>;
    class?: string;
  } = $props();
</script>

<ul class="flex flex-col {className}" aria-label="Participants" aria-live="polite">
  {#each participants as participant (participant.id)}
    <li class="flex items-center gap-1 {compact ? 'min-h-8' : 'min-h-11'}">
      <RoomPerson person={participant} {selfId} {compact} route={compact ? undefined : routes[participant.id]} />
      {#if onRemove && !participant.host}
        <Button variant="ghost" size="icon" class="bg-transparent {compact ? 'size-7' : 'size-9'}" title="Remove from room" aria-label={`Remove ${participant.name}`} onclick={() => void onRemove(participant.id)}><UserMinus class={compact ? 'size-3.5' : 'size-4'} /></Button>
      {/if}
    </li>
  {/each}
</ul>
