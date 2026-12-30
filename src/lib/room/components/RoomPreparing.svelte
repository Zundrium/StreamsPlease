<script lang="ts">
  import { Check } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Progress } from '$lib/ui/progress';
  import { isLargeFile, participantLabel } from '$lib/room/readiness';
  import { getTogether } from '$lib/social/context';
  import { mediaLabel } from '$lib/torrent/media';

  let { fileBytes, peers, speed }: { fileBytes: number; peers: number; speed: string } = $props();
  const { room } = getTogether();
  const stage = $derived(room.roomState?.stage);
  const checking = $derived(stage === 'check');
  const self = $derived(room.roster.find((person) => person.id === room.selfId));
  const hint = $derived(
    checking ? 'It starts when everyone is ready.'
      : isLargeFile(fileBytes) ? `This is a large file. The ready check opens when everyone has ${room.roomState?.position ? 'loaded' : '5 minutes to watch'}.`
      : 'It starts when everyone has loaded.'
  );
</script>

<div class="no-scrollbar pointer-events-none absolute inset-x-0 top-(--bar-height) bottom-(--chrome-bottom) z-20 flex overflow-y-auto p-5 text-white">
  <section class="center-vignette pointer-events-auto m-auto w-full max-w-sm" aria-labelledby="preparing-title">
    <div class="text-center">
      <h2 id="preparing-title" class="text-2xl font-semibold tracking-[-0.04em]" aria-live="polite">{checking ? 'Ready to watch?' : 'Getting everyone ready'}</h2>
      {#if room.roomState?.media}<p class="mt-1.5 line-clamp-2 text-sm wrap-anywhere">{mediaLabel(room.roomState.media)}</p>{/if}
      <p class="mt-1 text-xs text-white/70">{hint}</p>
    </div>
    <ul class="mt-6 grid gap-4" aria-label="Everyone’s progress">
      {#each room.roster as person (person.id)}
        {@const loaded = person.phase === 'ready'}
        <li class="grid gap-1.5 text-sm">
          <span class="flex items-center justify-between gap-3">
            <span class="min-w-0 truncate font-medium">{person.name}{person.id === room.selfId ? ' (you)' : ''}</span>
            <span class="flex shrink-0 items-center gap-1 text-xs tabular-nums text-white/75">
              {#if loaded && (person.confirmed || !checking)}<Check class="size-3.5 text-chart-2" />{/if}{participantLabel(person, stage)}
            </span>
          </span>
          <Progress class="h-1 bg-white/15 [&_[data-slot=progress-indicator]]:bg-white" value={loaded ? 100 : Math.round((person.progress ?? 0) * 100)} aria-label={`${person.name} loading progress`} />
        </li>
      {/each}
    </ul>
    {#if self?.phase === 'loading'}
      <p class="mt-5 text-center text-xs tabular-nums text-white/70">{peers} {peers === 1 ? 'seeder' : 'seeders'} · ↓ {speed}</p>
    {/if}
    {#if checking || room.canPlayAnyway}
      <div class="mt-6 flex flex-wrap justify-center gap-2">
        {#if checking}
          <Button disabled={room.selfPhase !== 'ready' || self?.confirmed} onclick={room.confirm}>{self?.confirmed ? 'You are ready' : 'Ready'}</Button>
        {/if}
        {#if room.canPlayAnyway}
          <Button variant="ghost" class="bg-white/10 text-white hover:bg-white/20 hover:text-white" onclick={room.playAnyway}>Play anyway</Button>
        {/if}
      </div>
    {/if}
  </section>
</div>
