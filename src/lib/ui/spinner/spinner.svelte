<script lang="ts">
	import { cn, type WithElementRef } from '$lib/ui/classes';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		class: className,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props();
</script>

<div
	bind:this={ref}
	data-slot="spinner"
	role="status"
	aria-label="Loading"
	class={cn(
		'size-5 animate-spin rounded-full border-2 border-(--text)/12 border-t-(--text)',
		className
	)}
	{...restProps}
></div>
