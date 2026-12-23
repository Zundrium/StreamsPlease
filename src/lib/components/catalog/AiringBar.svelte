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
  <div class="@container flex flex-col items-center justify-center gap-0.5 rounded-t-xl bg-black px-1.5 py-2 text-center text-white">
    <div class="text-[11px] font-medium leading-4 text-white/80 @min-[10rem]:text-xs @min-[11rem]:text-[13px]" role="timer">
      Next airing in
      <span class="font-semibold whitespace-nowrap tabular-nums text-white">{countdown}</span>
    </div>
    <time class="flex items-center justify-center gap-1 text-[10px] leading-3.5 text-white/65 @min-[10rem]:text-[11px]" datetime={new Date(airingAt).toISOString()}>
      <CalendarClock class="size-3 shrink-0" aria-hidden="true" />
      {weekday.format(airingAt)} at {time.format(airingAt)}
    </time>
  </div>
{/if}
