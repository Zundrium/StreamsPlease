<script module lang="ts">
  import { createSubscriber } from 'svelte/reactivity';

  const subscribe = createSubscriber((update) => {
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  });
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
  <div class="mb-1.5 flex flex-col items-center gap-0.5 rounded-lg bg-chart-1/8 px-1.5 py-1.5 text-center text-[11px] leading-4 ring-1 ring-inset ring-chart-1/15">
    <div class="flex flex-wrap items-baseline justify-center gap-x-1 font-medium lg:text-xs" role="timer">
      Next airing in
      <span class="font-semibold tabular-nums text-blue-700 dark:text-blue-300">{countdown}</span>
    </div>
    <time class="flex items-center justify-center gap-1 text-(--text)/65" datetime={new Date(airingAt).toISOString()}>
      <CalendarClock class="size-3 shrink-0" aria-hidden="true" />
      {weekday.format(airingAt)} at {time.format(airingAt)}
    </time>
  </div>
{/if}
