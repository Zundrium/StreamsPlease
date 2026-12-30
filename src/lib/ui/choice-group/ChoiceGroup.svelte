<script lang="ts" generics="T extends string | number | null">
  import { Check } from '@lucide/svelte';
  import { RadioGroup } from 'bits-ui';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  let { label, options, value, onSelect, disabled = false, compact = false }: {
    label: string;
    options: ReadonlyArray<{ value: T; label: string; description?: string; busy?: boolean }>;
    value: T | undefined;
    onSelect: (value: T) => void;
    disabled?: boolean;
    compact?: boolean;
  } = $props();

  function selection() {
    const index = options.findIndex(item => item.value === value);
    return index < 0 ? '' : String(index);
  }

  function select(index: string) {
    const item = options[Number(index)];
    if (item && index && !disabled) onSelect(item.value);
  }

  function rowClass(index: number, checked: boolean) {
    if (!compact) return index > 0 ? 'border-t border-(--text)/8' : '';
    const color = checked ? 'bg-chart-1 text-white' : 'bg-(--text)/5 hover:bg-(--text)/10 disabled:opacity-60';
    return `h-9 rounded-full px-4 text-sm tabular-nums transition-colors disabled:cursor-default ${color}`;
  }
</script>

<RadioGroup.Root
  bind:value={selection, select}
  {disabled}
  aria-label={label}
  orientation={compact ? 'horizontal' : 'vertical'}
  class={compact ? 'mt-4 flex flex-wrap gap-2' : 'overflow-hidden rounded-3xl bg-(--bg-elevated)'}
>
  {#each options as option, index (option.value)}
    <RadioGroup.Item value={String(index)}>
      {#snippet child({ props, checked })}
        <Button
          {...props} variant={compact ? 'surface' : 'option'} aria-busy={option.busy}
          class={rowClass(index, checked)}
        >
          {#if compact}
            {option.label}
          {:else}
            <span class="grid size-5 shrink-0 place-items-center rounded-full {checked ? 'bg-chart-1 text-white' : 'bg-(--text)/12 text-transparent'}">
              <Check class="size-3" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <strong class="text-sm tabular-nums">{option.label}</strong>
              {#if option.description}<small class="mt-0.5 text-(--text)/40">{option.description}</small>{/if}
            </span>
            {#if option.busy}
              <Spinner class="size-4" />
            {:else if checked}
              <span class="text-xs font-medium text-chart-1">Selected</span>
            {/if}
          {/if}
        </Button>
      {/snippet}
    </RadioGroup.Item>
  {/each}
</RadioGroup.Root>
