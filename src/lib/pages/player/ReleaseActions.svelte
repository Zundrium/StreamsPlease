<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { ArrowRightLeft, RotateCw, X } from '@lucide/svelte';
  import { callBackend } from '$lib/backend/invoke';
  import { Generation } from '$lib/async/generation';
  import type { EpisodeSession } from '$lib/app/episodes/session.svelte';
  import { errorMessage } from '$lib/shared/errors';
  import { releaseName } from '$lib/torrent/media';
  import type { TorrentSource } from '$lib/torrent/types';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';

  let { episodes, retry = false, lowerQuality = false }: {
    episodes: EpisodeSession; retry?: boolean; lowerQuality?: boolean;
  } = $props();

  let input = $state<HTMLInputElement | null>(null);
  let toggle = $state<HTMLButtonElement | null>(null);
  let expanded = $state(false);
  let link = $state('');
  let error = $state('');
  let pending = $state(false);
  const checks = new Generation();
  const next = $derived(episodes.alternate);
  const standard = $derived(episodes.standard);
  const lower = $derived(lowerQuality ? episodes.lower : undefined);
  const nextLabel = $derived.by(() => {
    if (next && next.magnet === lower?.magnet) return 'Try lower quality';
    return next?.hdr ? 'Try next best HDR' : 'Try different release';
  });
  const standardLabel = $derived(standard && standard.magnet === lower?.magnet
    ? 'Try lower quality without HDR' : 'Try next best standard');
  const separateLower = $derived(lower && lower.magnet !== next?.magnet && lower.magnet !== standard?.magnet ? lower : undefined);
  const primary = 'bg-white text-black hover:bg-white/90';
  const secondary = 'bg-white/12 text-white hover:bg-white/20 hover:text-white';
  const button = 'h-auto min-h-11 gap-2.5 px-5 py-2.5 motion-reduce:transition-none in-data-television:min-h-9 in-data-television:gap-2 in-data-television:px-4 in-data-television:py-1.5';

  onDestroy(() => checks.next());

  function details(source: TorrentSource) {
    const quality = source.quality ? source.quality + 'p' : '';
    const seeds = source.seeders === undefined ? '' : `${source.seeders} ${source.seeders === 1 ? 'seeder' : 'seeders'}`;
    return [quality, seeds].filter(Boolean).join(' · ');
  }

  async function showLink(open: boolean) {
    checks.next();
    pending = false;
    expanded = open;
    error = '';
    await tick();
    (open ? input : toggle)?.focus();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending || !link.trim()) return;
    const check = checks.next();
    pending = true;
    error = '';
    try {
      const source = await callBackend('torrent_link', { link: link.trim() });
      if (checks.isCurrent(check)) episodes.tryLink(source);
    } catch (reason) {
      if (checks.isCurrent(check)) error = errorMessage(reason);
    } finally {
      if (checks.isCurrent(check)) pending = false;
    }
  }
</script>

{#snippet choice(label: string, source: TorrentSource, action: () => void, style: string)}
  {@const info = details(source)}
  <Button class="{button} {style} @max-[27rem]:px-2.5 @max-[27rem]:py-2 @max-[27rem]:text-xs" onclick={action} disabled={episodes.switching}
    aria-label={label} title={[releaseName(source), info].filter(Boolean).join(' · ')}>
    <ArrowRightLeft class="size-4 @max-[27rem]:hidden" />
    <span>
      {label}
      {#if info}<span class="mt-0.5 block text-xs font-normal opacity-75 in-data-television:mt-0 in-data-television:leading-tight">{info}</span>{/if}
    </span>
  </Button>
{/snippet}

<div class="pointer-events-auto flex w-full flex-wrap items-center justify-center gap-2.5">
  {#if retry}
    <Button class="{button} {secondary}" onclick={() => void episodes.retry()} disabled={episodes.switching}>
      <RotateCw class="size-4" /> Try again
    </Button>
  {/if}
  {#if next}
    {@render choice(nextLabel, next, episodes.tryAnotherRelease, primary)}
  {/if}
  {#if separateLower}
    {@render choice('Try lower quality', separateLower, episodes.switchToLower, secondary)}
  {/if}
  {#if standard}
    {@render choice(standardLabel, standard, episodes.switchToStandard, next ? secondary : primary)}
  {:else if !next && !expanded}
    <Button bind:ref={toggle} class="{button} {secondary}" onclick={() => showLink(true)} disabled={episodes.switching}>
      <ArrowRightLeft class="size-4" /> Try different release
    </Button>
  {/if}
</div>
{#if expanded}
  <form class="mx-auto flex w-full max-w-md flex-col gap-2" onsubmit={submit}>
    <label for="alternate-link" class="text-sm text-white/75">No more suggestions. Paste a link for this video.</label>
    <div class="flex items-center gap-2">
      <Input id="alternate-link" class="bg-white/10 text-white placeholder:text-white/55 focus-visible:bg-white/15 focus-visible:ring-2"
        placeholder="magnet:?… or https://….torrent" bind:value={link} bind:ref={input} autocomplete="off" spellcheck={false}
        onkeydown={event => { if (event.key === 'Escape') void showLink(false); }}
        disabled={pending} aria-invalid={!!error} aria-describedby={error ? 'alternate-error' : undefined} />
      <Button type="submit" class={primary} disabled={pending || !link.trim()}>{pending ? 'Checking…' : 'Try link'}</Button>
      <Button variant="ghost" size="icon" class={secondary} data-mobile-back aria-label="Cancel link" onclick={() => showLink(false)}>
        <X class="size-4" />
      </Button>
    </div>
    {#if error}<p id="alternate-error" class="text-sm text-rose-300" role="alert">{error}</p>{/if}
  </form>
{/if}
