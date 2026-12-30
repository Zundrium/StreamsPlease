<script module lang="ts">
  import { Heart, Meh, ThumbsDown } from '@lucide/svelte';

  const badges = {
    love: { label: 'Love', icon: Heart, color: 'bg-chart-5' },
    maybe: { label: 'OK', icon: Meh, color: 'bg-chart-3' },
    pass: { label: 'Not for me', icon: ThumbsDown, color: 'bg-black/72' }
  };
</script>

<script lang="ts">
  import { cn } from '$lib/ui/classes';
  import type { DiscoveryVerdict } from '$lib/library/types';

  let {
    verdict,
    class: className,
    decorative = false
  }: {
    verdict?: DiscoveryVerdict;
    class?: string;
    decorative?: boolean;
  } = $props();

  const badge = $derived(verdict && badges[verdict]);
</script>

{#if badge}
  <span
    class={cn(
      'grid size-8 shrink-0 place-items-center rounded-full text-white shadow-lg backdrop-blur-md',
      badge.color,
      className
    )}
    title={`Taste: ${badge.label}`}
    role={decorative ? undefined : 'img'}
    aria-label={decorative ? undefined : `Taste: ${badge.label}`}
    aria-hidden={decorative ? 'true' : undefined}
  >
    <badge.icon class="size-4" fill={verdict === 'love' ? 'currentColor' : 'none'} />
  </span>
{/if}
