<script lang="ts">
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';

  let { error, onRetry, class: className, title = 'Weekly schedule unavailable' }: {
    error: string;
    onRetry: () => void;
    class?: string;
    title?: string;
  } = $props();
</script>

{#if error}
  <CatalogNotice
    kind="warning"
    class={className}
    {title}
    description={error}
    actionLabel="Retry schedule"
    onAction={onRetry}
  />
{/if}
