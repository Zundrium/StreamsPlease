<script module lang="ts">
  import { createSubscriber } from 'svelte/reactivity';

  const subscribe = createSubscriber((update) => {
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  });
  const subscribeMinute = createSubscriber((update) => {
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  });

  export function airingNow(): number {
    subscribeMinute();
    return Date.now();
  }

  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

  export function timeUntilAiring(airingAt?: number): number {
    if (!airingAt) return 0;
    const remaining = airingAt - Date.now();
    if (remaining > 0) subscribe();
    return Math.max(0, remaining);
  }
</script>

<script lang="ts">
  import { CalendarClock } from '@lucide/svelte';
  import { airingCountdown } from '$lib/catalog/airing';

  let { airingAt }: { airingAt: number } = $props();

  const countdown = $derived(airingCountdown(timeUntilAiring(airingAt)));
</script>

{#if countdown}
  <div class="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-(--bg-elevated)/72 px-5 whitespace-nowrap backdrop-blur max-sm:flex-auto max-sm:px-3">
    <CalendarClock class="size-4 shrink-0 text-(--text)/70" aria-hidden="true" />
    <div class="flex flex-col">
      <span role="timer" class="text-sm leading-4 font-medium text-(--text)/75">
        Next airing in <strong class="tabular-nums text-(--text)">{countdown}</strong>
      </span>
      <time class="text-xs leading-4 text-(--text)/60" datetime={new Date(airingAt).toISOString()}>
        {weekday.format(airingAt)} at {time.format(airingAt)}
      </time>
    </div>
  </div>
{/if}
