<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ContextMenu } from 'bits-ui';
  import { Link, UserRoundPlus, Users } from '@lucide/svelte';

  let { children, label, onSelect, onSync, person = false, disabled = false, class: className = '' }: {
    children: Snippet;
    label: string;
    onSelect: () => void;
    onSync?: () => void;
    person?: boolean;
    disabled?: boolean;
    class?: string;
  } = $props();
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger class={className}>
    {@render children()}
  </ContextMenu.Trigger>
  <ContextMenu.Portal>
    <ContextMenu.Content class="z-80 min-w-48 rounded-2xl bg-(--bg-elevated) p-1.5 text-(--text) shadow-2xl outline-none">
      <ContextMenu.Item
        {disabled}
        {onSelect}
        class="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-sm outline-none data-disabled:cursor-default data-disabled:opacity-50 data-highlighted:bg-(--text)/8"
      >
        {#if person}<UserRoundPlus class="size-4" />{:else}<Users class="size-4" />{/if}
        {label}
      </ContextMenu.Item>
      {#if onSync}
        <ContextMenu.Item
          onSelect={onSync}
          class="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2.5 text-sm outline-none data-highlighted:bg-(--text)/8"
        >
          <Link class="size-4" />
          Sync with a friend
        </ContextMenu.Item>
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Portal>
</ContextMenu.Root>
