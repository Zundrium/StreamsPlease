<script lang="ts">
  let { modules, label, class: className }: { modules: string; label: string; class: string } = $props();
  const quiet = 4;
  const size = $derived(Math.sqrt(modules.length));
  const path = $derived([...modules].map((dark, index) =>
    dark === '1' ? 'M' + index % size + ' ' + Math.floor(index / size) + 'h1v1h-1z' : '').join(''));
</script>

<svg
  class="shrink-0 rounded-xl bg-white {className}" shape-rendering="crispEdges" role="img" aria-label={label}
  viewBox="{-quiet} {-quiet} {size + 2 * quiet} {size + 2 * quiet}"
><path d={path} fill="#000" /></svg>
