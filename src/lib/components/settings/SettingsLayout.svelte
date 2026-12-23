<script lang="ts">
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { ChevronDown, PanelLeft, Settings, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Tabs, TabsList, TabsTrigger } from '$lib/components/ui/tabs';
  import { settingsGroups } from '$lib/components/settings/sections';

  let { active = $bindable(), appVersion, children }: {
    active: string;
    appVersion?: string;
    children: Snippet;
  } = $props();

  const desktop = new MediaQuery('(min-width: 48rem)');
  let pane: HTMLDivElement;
  let drawer = $state<HTMLDialogElement>();
  let menu = $state<HTMLDivElement | null>(null);
  let expanded = $state(false);

  function openSections(): void {
    if (!drawer) return;
    drawer.showModal();
    expanded = true;
    const selected = drawer.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  }

  function selectSection(id: string): void {
    active = id;
    pane.scrollTop = 0;
    drawer?.close();
  }

  $effect(() => {
    if (!desktop.current) return;
    expanded = false;
    menu?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  });
</script>

{#snippet sidebar()}
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex shrink-0 items-center gap-2.5 px-5 py-3 md:py-4">
      <Settings class="size-5 shrink-0 text-(--text)/65" />
      <h1 id="account-title" class="flex-1 text-lg font-semibold tracking-tight">Account settings</h1>
      {#if !desktop.current}
        <Button
          data-mobile-back={expanded || undefined} aria-label="Close settings menu"
          variant="ghost" size="icon" class="-mr-2 size-10 focus-visible:outline-2 focus-visible:outline-chart-1"
          onclick={() => drawer?.close()}
        ><X class="size-4" /></Button>
      {/if}
    </div>

    <TabsList
      bind:ref={menu}
      aria-label="Settings sections"
      class="min-h-0 w-full flex-1 flex-col items-stretch gap-0.5 overflow-y-auto overscroll-contain rounded-none bg-transparent px-3 pt-0 pb-2"
    >
      {#each settingsGroups as group, index (group.title)}
        <span
          class="shrink-0 px-3 pb-1 text-[0.6875rem] font-semibold tracking-wider text-(--text)/55 uppercase {index ? 'mt-3' : ''}"
          aria-hidden="true"
        >{group.title}</span>
        {#each group.sections as section (section.id)}
          {@const Icon = section.icon}
          <TabsTrigger
            value={section.id}
            class="group min-h-11 w-full shrink-0 justify-start gap-3 rounded-xl px-3 py-2 text-left text-sm whitespace-normal text-(--text)/75 hover:bg-(--text)/5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chart-1 data-[state=active]:bg-chart-1/14 data-[state=active]:text-(--text) data-[state=active]:shadow-none md:pointer-fine:min-h-[clamp(2rem,4dvh-0.25rem,2.5rem)] md:pointer-fine:py-1.5"
            onclick={() => drawer?.close()}
            onkeydown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') drawer?.close();
            }}
          >
            <Icon class="size-4 shrink-0 text-(--text)/55 group-data-[state=active]:text-chart-1" />
            {section.label}
          </TabsTrigger>
        {/each}
      {/each}
    </TabsList>

    <footer class="shrink-0 border-t border-(--text)/8 px-6 py-2.5 text-xs leading-5 text-(--text)/55 tabular-nums">
      <span class="font-medium text-(--text)/75">StreamsPlease</span>
      {#if appVersion}
        <p class="wrap-anywhere">Version {appVersion}</p>
      {/if}
    </footer>
  </div>
{/snippet}

<main class="h-full min-h-0 min-w-0 bg-(--bg) text-(--text)" aria-label="Account settings">
  <Tabs
    value={active} onValueChange={selectSection} orientation="vertical"
    activationMode={desktop.current ? 'automatic' : 'manual'}
    class="h-full min-h-0 min-w-0 gap-0 md:flex-row"
  >
    {#if desktop.current}
      <aside class="min-h-0 w-60 shrink-0 border-r border-(--text)/8 bg-black/8 lg:w-64 xl:w-68">
        {@render sidebar()}
      </aside>
    {:else}
      <div class="flex shrink-0 border-b border-(--text)/8 px-2 py-1.5">
        <Button
          variant="ghost" aria-label="Open settings menu" aria-controls="settings-drawer" aria-expanded={expanded} aria-haspopup="dialog"
          class="h-10 gap-2.5 bg-transparent px-3 font-medium text-(--text) focus-visible:outline-2 focus-visible:outline-chart-1"
          onclick={openSections}
        >
          <PanelLeft class="size-4" /> Account settings <ChevronDown class="size-3.5 text-(--text)/55" />
        </Button>
      </div>
      <dialog
        bind:this={drawer} id="settings-drawer" aria-labelledby="account-title"
        class="settings-drawer m-0 h-dvh max-h-none w-72 max-w-[calc(100vw-2rem)] overflow-hidden border-r border-(--text)/10 bg-(--bg) text-(--text) backdrop:bg-black/65"
        onclose={() => expanded = false}
        onpointerdown={(event) => { if (event.target === drawer) drawer?.close(); }}
      >
        {@render sidebar()}
      </dialog>
    {/if}

    <div bind:this={pane} class="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-6 pb-12 sm:px-7 md:pt-10 lg:px-12 lg:pt-14">
      <div class="mx-auto w-full max-w-[44rem]">
        {@render children()}
      </div>
    </div>
  </Tabs>
</main>

<style>
  .settings-drawer {
    padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
</style>
