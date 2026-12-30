<script lang="ts">
  import { AudioLines, Languages } from '@lucide/svelte';
  import { Select, SelectContent, SelectItem, SelectTrigger } from '$lib/ui/select';
  import type { MpvTrack } from '$lib/player/mpv/tracks';

  let { kind, tracks, onChange }: {
    kind: 'audio' | 'sub';
    tracks: MpvTrack[];
    onChange: (value: string) => void;
  } = $props();

  const audio = $derived(kind === 'audio');
  const choices = $derived(tracks.filter(track => track.type === kind));
  const selected = $derived(choices.find(track => track.selected));
  const Icon = $derived(audio ? AudioLines : Languages);
</script>

<Select type="single" value={String(selected?.id ?? (audio ? '' : 'no'))} onValueChange={onChange}>
  <SelectTrigger aria-label={audio ? 'Audio track' : 'Subtitle track'} class="player-track">
    <Icon class="size-4" />
    <span class="hidden max-w-20 truncate lg:block">{selected?.title || selected?.lang || (audio ? 'Audio' : 'Off')}</span>
  </SelectTrigger>
  <SelectContent>
    {#if !audio}<SelectItem value="no">Off</SelectItem>{/if}
    {#each choices as track (track.id)}
      <SelectItem value={String(track.id)}>{track.title || track.lang || `Track ${track.id}`}</SelectItem>
    {/each}
  </SelectContent>
</Select>
