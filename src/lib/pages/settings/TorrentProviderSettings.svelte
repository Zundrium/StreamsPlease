<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronDown, ChevronUp, GripVertical } from '@lucide/svelte';
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import { Button } from '$lib/ui/button';
  import { Switch } from '$lib/ui/switch';
  import type { ConfiguredProvider, TorrentProviderId, TorrentProviderPreference } from '$lib/torrent/types';

  let { providers, onChange, focus }: {
    providers: ConfiguredProvider[];
    onChange: (providers: TorrentProviderPreference[]) => void;
    focus: boolean;
  } = $props();

  let list: HTMLOListElement;

  let dragging = $state<TorrentProviderId | null>(null);
  const categories = [{ id: 'anime', label: 'Anime' }, { id: 'general', label: 'Series & Movies' }] as const;
  const names = new Intl.ListFormat('en');
  const enabled = $derived(categories.map(({ id, label }) => ({
    id, label, providers: providers.filter((provider) => provider.enabled && provider.category === id)
  })).filter((group) => group.providers.length));

  function categoryLabel(provider: ConfiguredProvider) {
    return categories.find(({ id }) => id === provider.category)?.label;
  }

  onMount(() => {
    if (focus) list.querySelector<HTMLElement>('[role="switch"]')?.focus();
  });

  function move(id: TorrentProviderId, destination: number) {
    const index = providers.findIndex((provider) => provider.id === id);
    if (index < 0 || index === destination || destination < 0 || destination >= providers.length) return;
    const next = [...providers];
    next.splice(destination, 0, ...next.splice(index, 1));
    onChange(next);
  }
</script>

<SettingsSection
  id="torrent-providers-title" title="Torrent providers"
  description="Choose where to search for episodes. Drag or use the arrows to set which provider gets first choice for each episode."
>
  <div>
    <ol bind:this={list} class="@container overflow-hidden rounded-3xl bg-(--bg-elevated)" aria-label="Torrent provider order">
      {#each providers as provider, index (provider.id)}
        <li
          data-remote-line
          class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-4 @min-[22rem]:flex {index ? 'border-t border-(--text)/8' : ''} {dragging === provider.id ? 'opacity-50' : ''}"
          draggable="true"
          ondragstart={(event) => {
            dragging = provider.id;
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
          <span class="col-span-2 min-w-0 flex-1 wrap-anywhere">
            <strong class="block text-sm {provider.enabled ? '' : 'text-(--text)/50'}">{provider.label}</strong>
            <small class="mt-0.5 block text-(--text)/45">{[categoryLabel(provider), provider.description].filter(Boolean).join(' · ')}</small>
          </span>
          <span class="col-start-2 flex shrink-0 gap-1">
            <Button variant="ghost" size="icon" class="size-9 rounded-full"
              aria-label={`Move ${provider.label} up`} title={`Move ${provider.label} up`}
              disabled={index === 0} onclick={() => move(provider.id, index - 1)}>
              <ChevronUp class="size-4" />
            </Button>
            <Button variant="ghost" size="icon" class="size-9 rounded-full"
              aria-label={`Move ${provider.label} down`} title={`Move ${provider.label} down`}
              disabled={index === providers.length - 1} onclick={() => move(provider.id, index + 1)}>
              <ChevronDown class="size-4" />
            </Button>
          </span>
          <Switch checked={provider.enabled} aria-label={`Use ${provider.label}`}
            onCheckedChange={(enabled) => onChange(providers.map((item) =>
              item.id === provider.id ? { ...item, enabled } : item))} />
        </li>
      {/each}
    </ol>
    <p class="mt-3 text-xs leading-5 text-(--text)/55" role="status">
      {#if enabled.length === 0}
        Torrent search is off. You can still browse catalog information.
      {/if}
      {#each enabled as { id, label, providers: [first, ...others] } (id)}
        <span class="block">
          {enabled.length > 1 ? `${label}: ` : ''}{others.length
            ? `${first.label} first, then ${names.format(others.map((provider) => provider.label))} for missing episodes.`
            : `Only ${first.label} will be used for episodes.`}
        </span>
      {/each}
    </p>
  </div>
</SettingsSection>
