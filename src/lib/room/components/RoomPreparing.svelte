<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ArrowDownToLine, Check, UsersRound } from '@lucide/svelte';
  import { Button } from '$lib/ui/button';
  import { Progress } from '$lib/ui/progress';
  import { isLargeFile, participantLabel } from '$lib/room/readiness';
  import { getTogether } from '$lib/social/context';
  import { mediaLabel } from '$lib/torrent/media';
  import { formatUploadSpeed } from '$lib/torrent/seeding';

  let { fileBytes, children }: { fileBytes: number; children: Snippet } = $props();
  const { room } = getTogether();
  const stage = $derived(room.roomState?.stage);
  const seeders = $derived(room.roomState?.media?.seeders);
  const checking = $derived(stage === 'check');
  const self = $derived(room.roster.find((person) => person.id === room.selfId));
  const hint = $derived(
    checking ? 'It starts when everyone is ready.'
      : isLargeFile(fileBytes) ? `This is a large file. The ready check opens when everyone has ${room.roomState?.position ? 'loaded' : '5 minutes to watch'}.`
      : 'It starts when everyone has loaded.'
  );
</script>

<div class="stage pointer-events-auto isolate flex w-full flex-col text-white">
  <section class="center-vignette m-auto flex max-h-full w-full min-w-0 max-w-[30rem] flex-col" aria-labelledby="preparing-title">
    <div class="shrink-0 text-center">
      <h2 id="preparing-title" class="text-2xl font-semibold tracking-[-0.04em]" aria-live="polite">{checking ? 'Ready to watch?' : 'Getting everyone ready'}</h2>
      {#if room.roomState?.media}
        <p class="mt-1.5 line-clamp-2 text-sm wrap-anywhere">
          {mediaLabel(room.roomState.media)}
          {#if seeders !== undefined}<span class="whitespace-nowrap text-white/75"> · {seeders} {seeders === 1 ? 'seeder' : 'seeders'} listed</span>{/if}
        </p>
      {/if}
      <p class="mt-1 text-xs text-white/70">{hint}</p>
    </div>
    <ul class="@container mt-6 grid min-h-0 gap-4 overflow-y-auto" aria-label="Everyone’s progress">
      {#each room.roster as person (person.id)}
        {@const loaded = person.phase === 'ready'}
        {@const transfer = person.transfer}
        <li class="grid min-w-0 gap-1.5 text-sm">
          <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @min-[25rem]:grid-cols-[minmax(0,1fr)_auto_5.25rem]">
            <span class="min-w-0 truncate font-medium">{person.name}{person.id === room.selfId ? ' (you)' : ''}</span>
            {#if transfer}
              <span class="col-span-2 row-start-2 flex items-center gap-3 text-xs tabular-nums text-white/70 @min-[25rem]:col-span-1 @min-[25rem]:col-start-2 @min-[25rem]:row-start-1">
                <span class="inline-flex items-center gap-1 @min-[25rem]:min-w-18" title="Connected peers">
                  <UsersRound class="size-3.5" />{transfer.peers} {transfer.peers === 1 ? 'peer' : 'peers'}
                </span>
                <span class="inline-flex items-center gap-1 @min-[25rem]:w-24" class:text-emerald-300={transfer.downloadMbps > 0}>
                  <ArrowDownToLine class="size-3.5" /><span class="sr-only">Download speed</span>{formatUploadSpeed(transfer.downloadMbps)}
                </span>
              </span>
            {/if}
            <span class="col-end-[-1] row-start-1 flex items-center justify-end gap-1 text-xs tabular-nums text-white/85">
              {#if loaded && (person.confirmed || !checking)}<Check class="size-3.5 text-chart-2" />{/if}{participantLabel(person, stage)}
            </span>
          </div>
          <Progress class="h-1 bg-white/15 [&_[data-slot=progress-indicator]]:bg-white" value={loaded ? 100 : Math.round((person.progress ?? 0) * 100)} aria-label={`${person.name} loading progress`} />
        </li>
      {/each}
    </ul>
    {@render children()}
    {#if checking || room.canPlayAnyway}
      <div class="actions mt-6 flex shrink-0 flex-wrap justify-center gap-2">
        {#if checking}
          <Button class="in-data-television:h-9" disabled={room.selfPhase !== 'ready' || self?.confirmed} onclick={room.confirm}>{self?.confirmed ? 'You are ready' : 'Ready'}</Button>
        {/if}
        {#if room.canPlayAnyway}
          <Button variant="ghost" class="bg-white/10 text-white hover:bg-white/20 hover:text-white in-data-television:h-9" onclick={room.playAnyway}>Play anyway</Button>
        {/if}
      </div>
    {/if}
  </section>
</div>

<style>
  .stage { container-type: size; }

  @container (height < 20rem) {
    h2 { font-size: 1.125rem; line-height: 1.4; }
    ul, .actions { margin-top: .625rem; gap: .5rem; }
    li { gap: .125rem; }
    p { margin-top: .125rem; }
  }

  :global([data-television]) section { max-width: 27rem; }
  :global([data-television]) h2 { font-size: 1.125rem; line-height: 1.4; }
  :global([data-television]) :is(ul, .actions) { margin-top: .625rem; gap: .5rem; }
  :global([data-television]) p { margin-top: .125rem; }
</style>
