<script lang="ts">
  import { tick } from 'svelte';
  import { Volume1, Volume2, VolumeX } from '@lucide/svelte';
  import { isTelevision } from '$lib/backend/invoke';
  import { dismissOutside } from '$lib/player/controls/dismiss';
  import { Button } from '$lib/ui/button';
  import { Slider } from '$lib/ui/slider';

  let { volume, muted, visible, onToggleMute, onChangeVolume }: {
    volume: number;
    muted: boolean;
    visible: boolean;
    onToggleMute: () => void | Promise<void>;
    onChangeVolume: (volume: number) => void | Promise<void>;
  } = $props();

  const panel = $props.id();
  let root: HTMLDivElement;
  let trigger = $state<HTMLButtonElement | null>(null);
  let open = $state(false);
  const level = $derived(muted ? 0 : Math.round(volume));
  const Icon = $derived(!level ? VolumeX : level < 50 ? Volume1 : Volume2);

  $effect(() => {
    if (!visible) open = false;
    if (open) return dismissOutside(() => (open = false), root);
  });

  async function toggle() {
    open = !open;
    if (!open) return trigger?.focus({ preventScroll: true });
    await tick();
    if (open) root?.querySelector<HTMLElement>('[role="slider"]')?.focus({ preventScroll: true });
  }

  function keydown(event: KeyboardEvent) {
    if (!open || !(event.target instanceof Element)) return;
    if (event.key !== 'Escape' && !(event.key === 'Enter' && event.target.matches('[role="slider"]'))) return;
    event.preventDefault();
    event.stopPropagation();
    void toggle();
  }
</script>

<div class="relative" bind:this={root} role="group" aria-label="Sound">
  <Button bind:ref={trigger} variant="ghost" size="icon" data-volume-trigger
    aria-label="Volume" aria-expanded={open} aria-controls={open ? panel : undefined}
    title={muted ? 'Muted' : `Volume · ${level}%`}
    class="text-white hover:bg-white/15 hover:text-white aria-expanded:bg-white/20"
    onclick={toggle} onkeydown={keydown}>
    <Icon class="size-4" />
  </Button>
  {#if open}
    <div id={panel} class="volume-panel absolute bottom-[calc(100%+2.5rem)] z-10 rounded-2xl border border-white/15 bg-neutral-900 p-3 text-white shadow-xl">
      <div class="flex items-center justify-between gap-4">
        <Button size="sm" variant="ghost" class="gap-2 bg-white/10 px-3 text-white hover:bg-white/20 hover:text-white"
          onclick={() => void onToggleMute()} onkeydown={keydown}>
          {#if muted}<Volume2 class="size-4" />Unmute{:else}<VolumeX class="size-4" />Mute{/if}
        </Button>
        <span class="pr-1 text-sm font-medium tabular-nums">{level}%</span>
      </div>
      <Slider type="single" value={level} max={100} step={isTelevision() ? 5 : 1} aria-label="Volume"
        data-remote-volume onkeydown={keydown}
        class="mt-1 h-9 [&_[data-slot=slider-track]]:h-1.5 [&_[data-slot=slider-track]]:bg-white/25 [&_[data-slot=slider-range]]:bg-white [&_[data-slot=slider-thumb]]:bg-white"
        onValueChange={value => void onChangeVolume(Number(value))} />
    </div>
  {/if}
</div>

<style>
  .volume-panel {
    width: min(16rem, 85vw);
    left: 50%;
    transform: translateX(-50%);
  }
  @media (width < 35rem) {
    .volume-panel { left: calc(50% - 4.625rem); }
  }
</style>
