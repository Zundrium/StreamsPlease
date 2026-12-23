<script lang="ts">
  import type { Snippet } from 'svelte';
  import { sectionIcons } from '$lib/components/settings/sections';

  let { id, title, description, children }: {
    id: keyof typeof sectionIcons;
    title: string;
    description: string;
    children: Snippet;
  } = $props();
  const Icon = $derived(sectionIcons[id]);
</script>

<section aria-labelledby={id} class="min-w-0">
  <header class="mb-4 space-y-1.5">
    <h2 {id} class="flex items-center gap-2.5 text-xl leading-tight font-semibold tracking-tight">
      <Icon class="size-5 shrink-0 text-chart-1" aria-hidden="true" />
      {title}
    </h2>
    <p class="max-w-prose text-sm leading-6 text-(--text)/65">{description}</p>
  </header>
  {@render children()}
</section>
