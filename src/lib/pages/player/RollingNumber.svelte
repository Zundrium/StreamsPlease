<script lang="ts">
  let { value, digits, active = false }: { value?: number; digits?: string; active?: boolean } = $props();

  const display = $derived(digits ?? value?.toLocaleString('en-US') ?? '—');
  const strength = $derived(active && value ? Math.min(100, 40 + Math.sqrt(value) * 16) : 0);
  let roll = $state.raw<{ previous: string; direction: 'rise' | 'fall' }>();
  let last: { value?: number; display: string } | undefined;

  $effect.pre(() => {
    const previous = last;
    last = { value, display };
    if (previous?.display === display) return;
    roll = previous?.value === undefined || value === undefined ? undefined : {
      previous: previous.display, direction: value > previous.value ? 'rise' : 'fall'
    };
  });
</script>

<span class="reel" style:--strength="{strength}%">
  {#key display}
    <span class="number" data-roll={roll?.direction}>
      {#if roll}<span class="previous" aria-hidden="true">{roll.previous}</span>{/if}
      <span>{display}</span>
    </span>
  {/key}
</span>

<style>
  .reel {
    display: inline-grid;
    overflow: hidden;
    white-space: nowrap;
    height: 1.24em;
    color: color-mix(in srgb, white, #51e6a4 var(--strength));
    transition: color 420ms ease;
    font-variant-numeric: tabular-nums;
    line-height: 1.24;
  }

  .number {
    position: relative;
    display: grid;
    justify-items: center;
  }

  .number > span { grid-area: 1 / 1; }
  .previous { position: absolute; visibility: hidden; width: max-content; }

  @media (prefers-reduced-motion: no-preference) {
    [data-roll='rise'] { --from: -105%; --flash: #51f8a7; }
    [data-roll='fall'] { --from: 105%; --flash: #ffc495; }
    [data-roll] > :last-child { animation: arrive 470ms cubic-bezier(.18,.8,.25,1.12); }
    [data-roll] .previous { animation: depart 270ms ease-in; }
  }

  @keyframes arrive {
    0% { transform: translateY(var(--from)); color: var(--flash); opacity: 0; }
    48% { color: var(--flash); opacity: 1; }
    100% { transform: translateY(0); }
  }

  @keyframes depart {
    from { transform: translateY(0); visibility: visible; }
    to { transform: translateY(calc(-1 * var(--from))); visibility: visible; opacity: 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .reel { transition: none; }
  }
</style>
