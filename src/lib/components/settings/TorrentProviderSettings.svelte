<script lang="ts">
  import { ChevronDown, ChevronUp, GripVertical, ListVideo } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Switch } from '$lib/components/ui/switch';
  import { enabledTorrentProviders, TORRENT_PROVIDERS } from '$lib/settings';
  import type { TorrentProviderId, TorrentProviderPreference } from '$lib/types';

  let { providers, onChange }: {
    providers: TorrentProviderPreference[];
    onChange: (providers: TorrentProviderPreference[]) => void;
  } = $props();

  let dragging = $state<TorrentProviderId | null>(null);
  const enabled = $derived(enabledTorrentProviders(providers));

  function move(id: TorrentProviderId, destination: number) {
    const index = providers.findIndex((provider) => provider.id === id);
    if (index < 0 || index === destination || destination < 0 || destination >= providers.length) return;
    const next = [...providers];
    next.splice(destination, 0, ...next.splice(index, 1));
    onChange(next);
  }
</script>

<section class="mt-10 grid gap-8 border-t border-(--text)/8 pt-10 md:grid-cols-[14rem_minmax(0,1fr)]" aria-labelledby="torrent-providers-title">
  <div class="text-reveal">
    <span class="mb-3 grid size-9 place-items-center rounded-full bg-(--text)/6 text-(--text)/55"><ListVideo class="size-4" /></span>
    <h2 id="torrent-providers-title" class="font-semibold">Torrent providers</h2>
    <p class="mt-2 text-sm leading-6 text-(--text)/45">Choose where to search for episodes. Drag or use the arrows to set which provider gets first choice for each episode.</p>
  </div>

  <div>
    <ol class="overflow-hidden rounded-3xl border border-(--text)/8 bg-(--bg-elevated)" aria-label="Torrent provider order">
      {#each providers as preference, index (preference.id)}
        {@const provider = TORRENT_PROVIDERS[preference.id]}
        <li
          class="flex items-center gap-3 px-4 py-4 {index ? 'border-t border-(--text)/8' : ''} {dragging === preference.id ? 'opacity-50' : ''}"
          draggable="true"
          ondragstart={(event) => {
            dragging = preference.id;
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          }}
          ondragend={() => (dragging = null)}
          ondragover={(event) => { if (dragging) event.preventDefault(); }}
          ondrop={(event) => {
            event.preventDefault();
            if (dragging) move(dragging, index);
            dragging = null;
          }}
        >
          <GripVertical class="size-4 shrink-0 cursor-grab text-(--text)/35" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <strong class="block text-sm {preference.enabled ? '' : 'text-(--text)/50'}">{provider.label}</strong>
            <small class="mt-0.5 block text-(--text)/45">{provider.description}</small>
          </span>
          <span class="flex shrink-0 gap-1">
            <Button variant="ghost" size="icon" class="size-9 rounded-full"
              aria-label={`Move ${provider.label} up`} title={`Move ${provider.label} up`}
              disabled={index === 0} onclick={() => move(preference.id, index - 1)}>
              <ChevronUp class="size-4" />
            </Button>
            <Button variant="ghost" size="icon" class="size-9 rounded-full"
              aria-label={`Move ${provider.label} down`} title={`Move ${provider.label} down`}
              disabled={index === providers.length - 1} onclick={() => move(preference.id, index + 1)}>
              <ChevronDown class="size-4" />
            </Button>
          </span>
          <Switch checked={preference.enabled} aria-label={`Use ${provider.label}`}
            onCheckedChange={(enabled) => onChange(providers.map((item) =>
              item.id === preference.id ? { ...item, enabled } : item))} />
        </li>
      {/each}
    </ol>
    <p class="mt-3 text-xs leading-5 text-(--text)/55" role="status">
      {#if enabled.length === 0}
        Torrent search is off. You can still browse catalog information.
      {:else if enabled.length === 1}
        Only {TORRENT_PROVIDERS[enabled[0]].label} will be used for episodes.
      {:else}
        {TORRENT_PROVIDERS[enabled[0]].label} first, then {TORRENT_PROVIDERS[enabled[1]].label} for missing episodes.
      {/if}
    </p>
  </div>
</section>
