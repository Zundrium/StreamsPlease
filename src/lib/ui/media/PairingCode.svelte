<script lang="ts">
  let { modules, label, width }: { modules: string; label: string; width: string } = $props();
  const quiet = 4;
  const size = $derived(Math.sqrt(modules.length));
  const path = $derived([...modules].map((dark, index) =>
    dark === '1' ? 'M' + index % size + ' ' + Math.floor(index / size) + 'h1v1h-1z' : '').join(''));
</script>

<svg
  class="h-auto shrink-0 bg-white scheme-only-light forced-color-adjust-none"
  style="width: {width}; width: round(down, {width}, {size + 2 * quiet}px)" shape-rendering="crispEdges" role="img" aria-label={label}
  viewBox="{-quiet} {-quiet} {size + 2 * quiet} {size + 2 * quiet}"
><path d={path} fill="#000" /></svg>
