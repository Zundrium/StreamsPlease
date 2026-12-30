<script lang="ts">
  import { DoorOpen, Pause, Play, X } from '@lucide/svelte';
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import { posterUrl } from '$lib/catalog/presentation';
  import { formatPlaybackTime } from '$lib/player/playback-state';

  let {
    eyebrow, title, episode, imageUrl, position, duration, actionLabel,
    busy = false, error = '', onContinue, onDismiss, class: className = '', handoff, roomName
  }: {
    eyebrow: string;
    title: string;
    episode: string;
    imageUrl: string;
    position: number;
    duration: number;
    actionLabel: string;
    handoff?: 'join' | 'paused' | 'continue';
    roomName?: string;
    busy?: boolean;
    error?: string;
    onContinue: () => void | Promise<void>;
    onDismiss?: () => void;
    class?: string;
  } = $props();

  const progress = $derived(duration > 0 ? Math.min(100, (position / duration) * 100) : 0);
</script>

<section aria-label={eyebrow} data-remote-float={handoff} class="overflow-hidden rounded-2xl bg-(--bg-elevated) text-(--text) {className}">
  <div class="flex items-center gap-3 p-3 {handoff ? 'max-sm:flex-wrap' : ''}">
    <span class="poster-art grid w-10 shrink-0 place-items-center rounded-lg bg-(--text)/8">
      {#if imageUrl}<RevealImage src={posterUrl(imageUrl)} alt="" />{:else}<Play class="size-4 text-(--text)/40" />{/if}
    </span>
    <div class="min-w-0 flex-1">
      <p class="truncate text-xs font-medium text-chart-1" aria-live="polite">{eyebrow}</p>
      {#if roomName}<p class="text-xs font-medium wrap-anywhere">{roomName}</p>{/if}
      <p class="truncate text-sm font-medium">{title}</p>
      {#if error}
        <p class="text-xs text-chart-5" role="alert">{error}</p>
      {:else}
        <p class="truncate text-xs tabular-nums text-(--text)/60">
          {episode ? `Episode ${episode} · ` : ''}{formatPlaybackTime(position)}{duration > 0 ? ` of ${formatPlaybackTime(duration)}` : ''}
        </p>
      {/if}
    </div>
    <Button size="sm" class="shrink-0 gap-1.5 {handoff ? 'max-sm:order-last max-sm:h-10 max-sm:w-full' : ''}" disabled={busy} onclick={() => void onContinue()}>
      {#if busy}<Spinner class="size-3.5" />
      {:else if handoff === 'join'}<DoorOpen class="size-4" />
      {:else if handoff === 'paused'}<Pause class="size-3.5" fill="currentColor" />
      {:else}<Play class="size-3.5" fill="currentColor" />{/if}
      <span class={handoff ? '' : 'max-sm:sr-only'}>{actionLabel}</span>
    </Button>
    {#if onDismiss}
      <Button variant="ghost" size="icon" class="size-8 shrink-0" aria-label="Dismiss" onclick={onDismiss}><X class="size-4" /></Button>
    {/if}
  </div>
  <div class="h-0.5 bg-(--text)/8" aria-hidden="true"><div class="h-full bg-chart-1" style={`width:${progress}%`}></div></div>
</section>
