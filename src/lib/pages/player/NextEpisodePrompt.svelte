<script lang="ts">
  import { Play, X } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';

  let {
    title,
    episode,
    imageUrl,
    eyebrow = 'Up next',
    actionLabel = 'Watch next',
    busy = false,
    onDismiss,
    onWatch
  }: {
    title: string;
    episode: string;
    imageUrl: string;
    eyebrow?: string;
    actionLabel?: string;
    busy?: boolean;
    onDismiss: () => void;
    onWatch: () => void | Promise<void>;
  } = $props();
</script>

<aside
  class="next-episode-prompt player-chrome pointer-events-auto absolute right-0 bottom-[calc(var(--chrome-bottom)+11rem)] min-[35rem]:bottom-[calc(var(--chrome-bottom)+8.5rem)] z-20 flex w-fit max-w-[min(32rem,100%)] items-center gap-4 p-4 text-white sm:px-6"
  aria-labelledby="next-episode-title"
  aria-live="polite"
>
  <div class="poster-art hidden w-20 shrink-0 rounded-xl bg-white/10 min-[26rem]:block">
    {#if imageUrl}
      <RevealImage src={imageUrl} alt="" />
    {:else}
      <span class="grid size-full place-items-center"><Play class="size-6 text-white/40" /></span>
    {/if}
  </div>
  <div class="min-w-0 flex-1">
    <span class="text-xs font-medium text-white/75">{eyebrow}</span>
    <h2 id="next-episode-title" class="mt-0.5 truncate text-base font-semibold tracking-[-0.02em]">{title}</h2>
    {#if episode}<p class="mt-0.5 text-xs text-white/75">Episode {episode}</p>{/if}
    <div class="mt-3 flex flex-wrap gap-2">
      <Button size="sm" class="gap-1.5 bg-white text-black hover:bg-white/85" disabled={busy} onclick={() => void onWatch()}>
        {#if busy}<Spinner class="size-3.5 border-black/20 border-t-black" />{:else}<Play class="size-3.5" fill="currentColor" />{/if}
        {actionLabel}
      </Button>
      <Button variant="ghost" size="sm" class="gap-1.5 bg-white/12 text-white hover:bg-white/20 hover:text-white" disabled={busy} onclick={onDismiss}><X class="size-3.5" /> Dismiss</Button>
    </div>
  </div>
</aside>

<style>
  .next-episode-prompt {
    animation: next-episode-enter 240ms ease-out;
  }

  .next-episode-prompt::before {
    content: '';
    position: absolute;
    inset: -5rem 0 -5rem -8rem;
    z-index: -1;
    background: radial-gradient(ellipse farthest-side at 70% 50%, rgb(0 0 0 / 88%), rgb(0 0 0 / 62%) 45%, transparent);
    pointer-events: none;
  }

  @keyframes next-episode-enter {
    from {
      opacity: 0;
      transform: translateX(2rem);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .next-episode-prompt {
      animation: none;
    }
  }
</style>
