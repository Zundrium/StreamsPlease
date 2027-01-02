<script lang="ts">
  import { AlertCircle, Check, X } from '@lucide/svelte';
  import { isTelevision } from '$lib/backend/invoke';
  import { Button } from '$lib/ui/button';
  import { Card } from '$lib/ui/card';
  import { Spinner } from '$lib/ui/spinner';
  import { getTogether } from '$lib/social/context';
  import { friendId } from '$lib/social/codes';
  import FriendAvatar from '$lib/social/components/FriendAvatar.svelte';

  let { centered = false, inline = false }: { centered?: boolean; inline?: boolean } = $props();
  const together = getTogether();
  const { social, room } = together;
  let request = $derived(social.requests[0]);
  let switching = $derived(room.active);
  const placement = $derived.by(() => {
    if (inline) return 'shrink-0 border-t border-(--text)/10 pt-2 empty:hidden';
    const floating = 'fixed z-90 max-h-[calc(100vh-6rem)] w-84 max-w-[calc(100vw-2.5rem)]';
    if (together.panel) return floating + ' right-4 top-5 lg:max-w-[calc(50vw-18rem)]';
    if (centered && isTelevision() && !request) return floating + ' right-[calc(var(--safe-x)+4.5rem)] top-[calc(var(--safe-y)+4rem)]';
    if (centered) return floating + ' left-1/2 top-38 -translate-x-1/2 roomy:top-20';
    return floating + (switching ? ' left-1/2 top-20 -translate-x-1/2' : ' right-5 top-20');
  });

  $effect(() => {
    const notice = social.notice;
    if (!notice || request) return;
    const timer = setTimeout(() => {
      if (social.notice === notice) social.notice = null;
    }, notice.error ? 8_000 : 4_000);
    return () => clearTimeout(timer);
  });
</script>

<div data-remote-float class="pointer-events-none flex flex-col gap-2 text-(--text) [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1 {placement}">
  {#if request}
    {@const prompt = request}
    {@const joining = prompt.type === 'invitation'}
    <Card class="pointer-events-auto gap-3 p-4 shadow-2xl" aria-label={joining ? 'Room invitation' : prompt.type === 'sync' ? 'Sync request' : 'Friend request'} role="region">
      <div class="flex items-start gap-3" aria-live="polite">
        <FriendAvatar friend={prompt.from} />
        <div class="min-w-0 flex-1 text-sm">
          <p class="break-words font-medium">
            {prompt.from.name} {joining ? 'invited you to watch together' : prompt.type === 'sync' ? 'wants to sync a series with you' : 'sent you a friend request'}
          </p>
          {#if prompt.type === 'invitation'}
            <p class="mt-1 break-words text-(--text)/70">
              {prompt.watching ? prompt.watching.title + (prompt.watching.episode ? ' · E' + prompt.watching.episode : '') : 'Join their room'}
            </p>
          {:else if prompt.type === 'sync'}
            <p class="mt-1 break-words text-(--text)/70">{prompt.series.title}</p>
          {:else}
            <p class="mt-1 font-mono text-xs text-(--text)/52">ID {friendId(prompt.from.code).slice(0, 10)}</p>
          {/if}
        </div>
        {#if social.requests.length > 1}
          <span class="text-xs text-(--text)/50">+{social.requests.length - 1}</span>
        {/if}
      </div>
      {#if joining}
        <p class="text-xs leading-relaxed text-(--text)/60">
          {switching ? (room.role === 'host' ? 'Joining ends your room. ' : 'Joining leaves your room. ') : ''}
          The host picks what plays and can see your IP. Episodes download and seed over BitTorrent.
        </p>
      {:else if prompt.type === 'sync'}
        <p class="text-xs leading-relaxed text-(--text)/60">You will only be able to play this series in a room together. You can unsync at any time.</p>
      {/if}
      <div class="grid grid-cols-[auto_1fr] gap-2">
        <Button size="sm" variant="ghost" disabled={social.responding} onclick={() => void together.answer(prompt, false)}>
          <span class="text-sm">Decline</span>
        </Button>
        <Button size="sm" disabled={social.responding || social.connecting || room.role === 'connecting'} onclick={() => void together.answer(prompt, true)}>
          {#if social.responding}<Spinner class="mr-2 size-3.5" />{/if}
          <span class="text-sm">{joining ? switching ? 'Switch rooms' : 'Accept & join' : 'Accept'}</span>
        </Button>
      </div>
    </Card>
  {:else if social.notice && (!together.panel || social.notice.text !== room.error)}
    <Card class="pointer-events-auto flex-row items-center gap-3 rounded-2xl p-3 pl-4 text-sm shadow-2xl" role={social.notice.error ? 'alert' : 'status'}>
      {#if social.notice.error}
        <AlertCircle class="size-4 shrink-0 text-chart-5" />
      {:else}
        <Check class="size-4 shrink-0 text-chart-2" />
      {/if}
      <span class="min-w-0 flex-1 break-words">{social.notice.text}</span>
      {#if !isTelevision() || social.notice.error}
        <Button variant="ghost" size="icon" class="size-7" aria-label="Dismiss notification" onclick={() => (social.notice = null)}><X class="size-3.5" /></Button>
      {/if}
    </Card>
  {:else if together.waiting && !together.panel && !centered}
    <Button variant="surface"
      class="pointer-events-auto flex items-center gap-3 rounded-2xl bg-(--bg-elevated) px-4 py-3 text-left text-sm shadow-2xl hover:brightness-110 focus-visible:outline-chart-1"
      onclick={() => (together.panel = 'room')}
    >
      <Spinner class="size-4 shrink-0" />
      <span class="min-w-0 flex-1 truncate">Waiting for friends · {together.waiting}</span>
    </Button>
  {/if}
</div>
