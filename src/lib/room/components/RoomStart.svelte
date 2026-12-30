<script lang="ts">
  import { DoorOpen, Link, LogIn, Plus } from '@lucide/svelte';
  import RoomInvite from '$lib/room/components/RoomInvite.svelte';
  import RoomJoin from '$lib/room/components/RoomJoin.svelte';
  import RoomLink from '$lib/room/components/RoomLink.svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import { getTogether } from '$lib/social/context';

  let { onAdd, headings = true }: { onAdd: () => void; headings?: boolean } = $props();
  const together = getTogether();
  const { room, social } = together;
  const quiet = 'gap-1.5 bg-(--text)/10 text-(--text) hover:bg-(--text)/20';
  let form = $state<'join' | 'link' | null>(null);
  const host = $derived(room.role === 'host');
  const canJoin = $derived(room.idleHost);
  const text = $derived.by(() => {
    if (room.role === 'guest') {
      return {
        title: room.selfId === 0 ? 'Pick something on your other device' : 'Waiting for the host to pick something',
        detail: 'You can already add episodes to the queue.'
      };
    }
    if (host) return { title: 'Invite people to your room', detail: 'Send the code or invite a friend. Then pick something to watch.' };
    return { title: 'Watch together', detail: 'Create a room and invite people with a code. You can also watch on your own.' };
  });

  function toggle(next: 'join' | 'link'): void {
    form = form === next ? null : next;
  }
</script>

{#if room.role === 'connecting'}
  <div class="flex flex-col items-center gap-4 text-sm" role="status" aria-live="polite">
    <Spinner class="size-9 border-[3px]" />
    {room.automatic ? 'Opening your room' : 'Connecting to the room'}
    <Button variant="ghost" size="sm" class={quiet} onclick={() => void (room.automatic ? together.endRoom() : together.leave())}>Cancel</Button>
  </div>
{:else}
  <div class="flex w-full flex-col gap-6">
    {#if headings}
      <div class="text-center">
        {#if room.inRoom}<p class="mb-2 text-sm text-(--text)/75 roomy:hidden">{room.hostName} · {room.roleLabel}</p>{/if}
        <h2 class="text-2xl font-semibold tracking-[-0.04em] wrap-anywhere sm:text-3xl" aria-live="polite">{text.title}</h2>
        <p class="mt-2 text-sm leading-relaxed text-(--text)/70">{text.detail}</p>
      </div>
    {/if}
    {#if together.waiting}
      <p role="status" class="flex items-center justify-center gap-2 text-sm"><Spinner class="size-4" />Waiting for friends to join · {together.waiting}</p>
    {/if}
    {#if host}
      <RoomInvite />
    {:else if room.role === 'solo'}
      <Button size="lg" class="gap-2 self-center" disabled={!social.id || social.connecting} onclick={() => void together.openRoom()}><DoorOpen class="size-4.5" />Create room</Button>
      <RoomJoin />
    {/if}
    {#if !together.queue.current}
      <div class="flex flex-wrap justify-center gap-2">
        {#if headings}<Button size="sm" class="gap-1.5" onclick={onAdd}><Plus class="size-4" />Add a series</Button>{/if}
        {#if canJoin}<Button variant="ghost" size="sm" class={quiet} aria-expanded={form === 'join'} onclick={() => toggle('join')}><LogIn class="size-4" />Join a room</Button>{/if}
        {#if together.canPlayLink}<Button variant="ghost" size="sm" class={quiet} aria-expanded={form === 'link'} onclick={() => toggle('link')}><Link class="size-4" />Play a link</Button>{/if}
      </div>
    {/if}
    {#if form === 'join' && canJoin}<RoomJoin />{/if}
    {#if form === 'link' && together.canPlayLink}<RoomLink />{/if}
  </div>
{/if}
