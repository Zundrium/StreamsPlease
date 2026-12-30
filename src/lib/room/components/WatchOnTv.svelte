<script lang="ts">
  import { Cast, ChevronRight, TvMinimalPlay } from '@lucide/svelte';
  import { isTelevision } from '$lib/backend/invoke';
  import { getTogether } from '$lib/social/context';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  let { compact = false, row = false }: { compact?: boolean; row?: boolean } = $props();
  const together = getTogether();
  const { room, social } = together;
  const pending = $derived(together.connectingTv);
  const disabled = $derived(pending || !social.id || room.role === 'connecting' || room.link !== 'connected');
  const label = $derived(pending ? 'Connecting TV…' : 'Watch on TV');
</script>

{#if !isTelevision()}
  <Button
    variant={row ? 'option' : compact ? 'ghost' : 'default'} size={compact ? 'icon' : 'default'}
    class={row ? 'gap-3 rounded-2xl p-3' : compact ? 'text-white hover:bg-white/10 hover:text-white' : 'gap-2'}
    title={label} aria-label={label} aria-haspopup="dialog" aria-busy={pending} {disabled}
    onclick={() => (together.panel = 'tv')}
  >
    {#if pending}<Spinner class="size-5" />
    {:else if compact}<Cast class="size-4" />
    {:else}<TvMinimalPlay class="size-5 {row ? 'text-chart-1' : ''}" />{/if}
    {#if row}
      <span class="grid min-w-0 flex-1 gap-0.5">
        <span class="font-medium">{label}</span>
        <span class="text-xs leading-5 text-(--text)/65">Your TV joins the room without syncing your profile.</span>
      </span>
      <ChevronRight class="size-4 text-(--text)/55" />
    {:else if !compact}{label}{/if}
  </Button>
{/if}
