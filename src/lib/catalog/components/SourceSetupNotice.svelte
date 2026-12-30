<script lang="ts">
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import type { SourceSetup } from '$lib/catalog/contracts';
  import { Button } from '$lib/ui/button';
  import { cn } from '$lib/ui/classes';

  let { setup, centered = false, class: className }: {
    setup: SourceSetup;
    centered?: boolean;
    class?: string;
  } = $props();

  const texts = {
    add: {
      title: 'Add a source to find episodes',
      description: 'StreamsPlease has no sources of its own. You can browse the catalog without one.',
      action: 'Add provider configuration'
    },
    choose: {
      title: 'All providers are switched off',
      description: 'Switch one on to find episodes.',
      action: 'Choose providers'
    }
  };
  const text = $derived(texts[setup.kind]);
</script>

{#if centered}
  <CatalogNotice centered class={className} title={text.title} description={text.description}
    actionLabel={text.action} onAction={setup.open} />
{:else}
  <section class={cn('flex flex-col gap-4 rounded-3xl bg-(--bg-elevated) p-5 text-left sm:flex-row sm:items-center', className)} role="status">
    <div class="min-w-0 flex-1">
      <h2 class="text-sm font-semibold">{text.title}</h2>
      <p class="mt-1 text-sm leading-6 text-(--text)/60">{text.description}</p>
    </div>
    <Button variant="ghost" class="shrink-0 self-start sm:self-auto" onclick={setup.open}>{text.action}</Button>
  </section>
{/if}
