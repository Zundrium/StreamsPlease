<script lang="ts">
  import { AudioLines, Captions } from '@lucide/svelte';
  import { Select, SelectContent, SelectItem, SelectTrigger } from '$lib/ui/select';
  import { dismissOutside } from '$lib/player/controls/dismiss';
  import type { MpvTrack } from '$lib/player/mpv/tracks';

  let { kind, tracks, visible, onChange }: {
    kind: 'audio' | 'sub';
    tracks: MpvTrack[];
    visible: boolean;
    onChange: (value: string) => void;
  } = $props();

  const audio = $derived(kind === 'audio');
  const choices = $derived(tracks.filter(track => track.type === kind));
  const selected = $derived(choices.find(track => track.selected));
  const Icon = $derived(audio ? AudioLines : Captions);
  const available = $derived(choices.length > (audio ? 1 : 0));
  const label = $derived(audio ? 'Audio track' : 'Subtitle track');
  let trigger = $state<HTMLButtonElement | null>(null);
  let content = $state<HTMLDivElement | null>(null);
  let open = $state(false);

  $effect(() => {
    if (!available || !visible) open = false;
    if (open) return dismissOutside(() => (open = false), trigger, content);
  });

  function trackName(track: MpvTrack) {
    const name = track.title || track.lang;
    if (!name) return `Track ${track.id}`;
    const unique = !choices.some(other => other !== track && (other.title || other.lang) === name);
    if (unique) return name;
    return [name, track.codec?.toUpperCase(), track.id].filter(Boolean).join(' · ');
  }
</script>

{#if available}
  {@const name = selected ? trackName(selected) : audio ? 'Audio' : 'Off'}
  <Select type="single" bind:open value={String(selected?.id ?? (audio ? '' : 'no'))} onValueChange={onChange}>
    <SelectTrigger bind:ref={trigger} aria-label={label} title={`${label} · ${name}`} class="player-track">
      <Icon class="size-4" />
      <span class="hidden max-w-20 truncate lg:block">{name}</span>
    </SelectTrigger>
    <SelectContent bind:ref={content} side="top" align="end" class="max-w-[min(85vw,24rem)]">
      {#if !audio}<SelectItem value="no">Off</SelectItem>{/if}
      {#each choices as track (track.id)}
        <SelectItem value={String(track.id)}>{trackName(track)}</SelectItem>
      {/each}
    </SelectContent>
  </Select>
{/if}
