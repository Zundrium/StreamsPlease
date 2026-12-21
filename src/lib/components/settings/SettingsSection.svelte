<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { LucideIcon } from '@lucide/svelte';
  import SectionHeader from '$lib/components/shared/SectionHeader.svelte';

  let { id, title, icon: Icon, description, children }: {
    id: string;
    title: string;
    icon: LucideIcon;
    description: string;
    children: Snippet;
  } = $props();
</script>

<section class="not-first:mt-10" aria-labelledby={id}>
  <SectionHeader {id} {title} />
  <div class="mt-6 grid gap-5 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-8">
    <div class="text-reveal flex items-start gap-3 md:flex-col">
      <span class="grid size-9 shrink-0 place-items-center rounded-full bg-(--text)/6 text-(--text)/55">
        <Icon class="size-4" />
      </span>
      <p class="text-sm leading-6 text-(--text)/60">{description}</p>
    </div>
    {@render children()}
  </div>
</section>
