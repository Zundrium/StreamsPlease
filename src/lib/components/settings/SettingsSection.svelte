<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { SettingsSectionId } from '$lib/components/settings/sections';
  import { TabsContent } from '$lib/components/ui/tabs';

  let { id, title, description, children }: {
    id: SettingsSectionId;
    title: string;
    description: string;
    children: Snippet;
  } = $props();
</script>

<TabsContent value={id} class="min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-chart-1">
  <header class="mb-6 space-y-2 sm:mb-8">
    <h2 {id} class="text-2xl font-semibold tracking-[-0.035em] sm:text-[1.75rem]">{title}</h2>
    <p class="max-w-prose text-sm leading-6 text-(--text)/65">{description}</p>
  </header>
  {@render children()}
</TabsContent>
