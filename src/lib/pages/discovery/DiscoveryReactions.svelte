<script lang="ts">
  import { Heart, Meh, ThumbsDown } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import type { DiscoveryVerdict } from '$lib/library/types';

  let { disabled, decide }: {
    disabled: boolean;
    decide: (verdict: DiscoveryVerdict) => Promise<void>;
  } = $props();

  const choices = [
    {
      verdict: 'love', label: 'Love it', detail: 'Add to my library', icon: Heart,
      button: 'love-button bg-emerald-500 shadow-[0_18px_42px_-24px_rgba(16,185,129,0.95)] hover:bg-emerald-400 dark:bg-emerald-500 dark:hover:bg-emerald-400',
      badge: 'love-heart text-pink-500'
    },
    {
      verdict: 'maybe', label: 'Looks okay', detail: 'Maybe I’ll try it', icon: Meh,
      button: 'maybe-button bg-amber-400 shadow-[0_18px_42px_-24px_rgba(245,158,11,0.95)] hover:bg-amber-300 hover:text-white dark:bg-amber-400 dark:text-white dark:hover:bg-amber-300',
      badge: 'maybe-face text-amber-400'
    },
    {
      verdict: 'pass', label: 'Not for me', detail: 'Hard pass', icon: ThumbsDown,
      button: 'pass-button bg-red-500 shadow-[0_18px_42px_-24px_rgba(239,68,68,0.95)] hover:bg-red-400 hover:text-white dark:bg-red-500 dark:text-white dark:hover:bg-red-400',
      badge: 'pass-thumb text-red-500'
    }
  ] as const;
</script>

<div class="responses mt-4 grid w-full grid-cols-3 gap-2 sm:mt-6 sm:gap-3">
  {#each choices as choice (choice.verdict)}
    <Button
      variant={choice.verdict === 'love' ? 'default' : 'ghost'}
      size="lg"
      class="reaction-button group relative h-20 justify-start overflow-hidden rounded-full px-5 text-white sm:h-[5.25rem] sm:px-6 {choice.button}"
      {disabled}
      onclick={() => void decide(choice.verdict)}
    >
      <span class="grid size-11 shrink-0 place-items-center rounded-full bg-white shadow-sm {choice.badge}">
        <choice.icon class="size-6" fill={choice.verdict === 'love' ? 'currentColor' : 'none'} strokeWidth={2.5} />
      </span>
      <span class="ml-3.5 flex flex-col items-start">
        <span class="flex items-end">
          <strong class="text-base font-semibold tracking-[-0.025em] sm:text-lg">{choice.label}</strong>
          {#if choice.verdict === 'maybe'}
            <span class="maybe-dots ml-1.5 mb-1 flex items-center gap-1" aria-hidden="true">
              <i></i><i></i><i></i>
            </span>
          {/if}
        </span>
        <small class="text-xs font-medium {choice.verdict === 'maybe' ? 'text-white/75' : 'text-white/70'}">{choice.detail}</small>
      </span>
    </Button>
  {/each}
</div>

<style>
  @media (width < 46rem) {
    .responses :global(.reaction-button) {
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 5rem;
      gap: 0.3rem;
      padding: 0;
      border-radius: 1.25rem;
    }

    .responses :global(.reaction-button > span:first-child) {
      width: 2rem;
      height: 2rem;
    }

    .responses :global(.reaction-button > span:last-child) {
      margin: 0;
    }

    .responses strong {
      font-size: clamp(0.75rem, 3.5vw, 0.95rem);
    }

    .responses small, .responses .maybe-dots {
      display: none;
    }
  }

  :global(.reaction-button) {
    isolation: isolate;
    transition:
      transform 240ms var(--ease-spring),
      box-shadow 240ms ease,
      background-color 180ms ease;
  }

  :global(.reaction-button::before) {
    position: absolute;
    inset: 0;
    z-index: -1;
    background: linear-gradient(115deg, transparent 20%, rgb(255 255 255 / 0.2) 46%, transparent 72%);
    content: '';
    transform: translateX(-115%);
    transition: transform 550ms ease;
  }

  :global(.reaction-button:hover:not(:disabled)) {
    transform: translateY(-4px);
  }

  :global(.reaction-button:hover:not(:disabled)::before) {
    transform: translateX(115%);
  }

  :global(.love-button:hover:not(:disabled) .love-heart) {
    animation: heart-jiggle 680ms var(--ease-spring) both;
  }

  :global(.maybe-button:hover:not(:disabled) .maybe-face) {
    animation: face-consider 900ms ease-in-out infinite alternate;
  }

  .maybe-dots i {
    width: 0.28rem;
    height: 0.28rem;
    border-radius: 999px;
    background: currentcolor;
    opacity: 0;
    transform: translateY(0.35rem) scale(0);
  }

  :global(.maybe-button:hover:not(:disabled) .maybe-dots i) {
    animation: dot-pop 720ms var(--ease-spring) infinite alternate;
  }

  :global(.maybe-button:hover:not(:disabled) .maybe-dots i:nth-child(2)) {
    animation-delay: 110ms;
  }

  :global(.maybe-button:hover:not(:disabled) .maybe-dots i:nth-child(3)) {
    animation-delay: 220ms;
  }

  :global(.pass-button:hover:not(:disabled) .pass-thumb) {
    animation: thumb-bounce-down 720ms var(--ease-spring) both;
  }

  @keyframes heart-jiggle {
    0%,
    100% { transform: rotate(0) scale(1); }
    18% { transform: rotate(-13deg) scale(1.09); }
    36% { transform: rotate(11deg) scale(1.12); }
    54% { transform: rotate(-8deg) scale(1.08); }
    72% { transform: rotate(5deg) scale(1.04); }
  }

  @keyframes face-consider {
    from { transform: rotate(-4deg) translateY(0); }
    to { transform: rotate(4deg) translateY(-2px); }
  }

  @keyframes dot-pop {
    0%,
    20% {
      opacity: 0;
      transform: translateY(0.35rem) scale(0);
    }
    75%,
    100% {
      opacity: 0.95;
      transform: translateY(0) scale(1);
    }
  }

  @keyframes thumb-bounce-down {
    0%,
    100% { transform: translateY(0) rotate(0); }
    30% { transform: translateY(10px) rotate(8deg); }
    52% { transform: translateY(4px) rotate(3deg); }
    72% { transform: translateY(8px) rotate(6deg); }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.reaction-button:hover:not(:disabled) .love-heart),
    :global(.maybe-button:hover:not(:disabled) .maybe-face),
    :global(.maybe-button:hover:not(:disabled) .maybe-dots i),
    :global(.pass-button:hover:not(:disabled) .pass-thumb) {
      animation: none;
    }
  }
</style>
