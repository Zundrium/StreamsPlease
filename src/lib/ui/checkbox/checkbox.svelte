<script lang="ts">
	import Icon from '@iconify/svelte';
	import { Checkbox as CheckboxPrimitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$lib/ui/classes';

	let {
		ref = $bindable(null),
		checked = $bindable(false),
		indeterminate = $bindable(false),
		class: className,
		...restProps
	}: WithoutChildrenOrChild<CheckboxPrimitive.RootProps> = $props();
</script>

<CheckboxPrimitive.Root
	bind:ref
	data-slot="checkbox"
	class={cn(
		'peer flex size-5 shrink-0 items-center justify-center rounded-md bg-(--text)/12 outline-none focus-visible:ring-2 focus-visible:ring-chart-1 transition-colors duration-150 data-[state=checked]:bg-(--text) data-[state=checked]:text-(--bg) disabled:cursor-not-allowed disabled:opacity-50',
		className
	)}
	bind:checked
	bind:indeterminate
	{...restProps}
>
	{#snippet children({ checked, indeterminate })}
		{#if indeterminate}
			<Icon icon="heroicons:minus-solid" class="size-3.5" aria-hidden="true" />
		{:else if checked}
			<Icon icon="heroicons:check-solid" class="size-3.5" aria-hidden="true" />
		{/if}
	{/snippet}
</CheckboxPrimitive.Root>
