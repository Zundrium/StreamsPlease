<script lang="ts">
  import { Search, X } from '@lucide/svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { Button } from '$lib/ui/button';
  import { InputGroup, InputGroupAddon, InputGroupInput } from '$lib/ui/input-group';

  let {
    value = $bindable(''), class: className, label, clearLabel = 'Clear search', onClear, ...input
  }: Omit<HTMLInputAttributes, 'value' | 'class'> & {
    value: string;
    class?: string;
    label: string;
    clearLabel?: string;
    onClear?: () => void;
  } = $props();

  function clear() {
    value = '';
    onClear?.();
  }
</script>

<InputGroup class={className}>
  <InputGroupAddon><Search class="size-4" /></InputGroupAddon>
  <InputGroupInput {...input} bind:value aria-label={label} />
  {#if value}
    <InputGroupAddon align="inline-end">
      <Button variant="surface" aria-label={clearLabel} class="grid size-6 place-items-center rounded-full" onclick={clear}>
        <X class="size-3.5" />
      </Button>
    </InputGroupAddon>
  {/if}
</InputGroup>
