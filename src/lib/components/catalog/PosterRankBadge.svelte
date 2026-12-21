<script lang="ts">
  let { rank, finish }: {
    rank: number;
    finish: 'gold' | 'silver' | 'bronze' | 'platinum' | 'diamond';
  } = $props();
</script>

<div
  class="rank rank-badge relative col-start-1 row-start-1 isolate self-start justify-self-center rounded-full"
  data-rank={rank}
  data-finish={finish}
  role="img"
  aria-label={`Ranked number ${rank}`}
>
  <div class="badge {finish}">
    <span class="glossy"></span>
    <div class="umbrella">
      {#each { length: 12 }}
        <span class="facet"></span>
      {/each}
    </div>
    <div class="inner"></div>
  </div>
  <span class="tech rank-number pointer-events-none absolute inset-0 z-10 flex items-center justify-center font-extrabold leading-none tracking-[-0.045em]">
    <span class="mr-[0.04em] text-[0.72em] font-semibold">#</span>{rank}
  </span>
</div>

<style>
  .rank {
    font-size: calc(var(--rank-size) / 15);
  }

  [data-finish='gold'] {
    --metal: #ffd046;
    --highlight: #ffffd5;
    --shade: #f16912;
    --depth: #4f2c04;
  }

  [data-finish='silver'] {
    --metal: #838489;
    --highlight: #f3f4ff;
    --shade: #516262;
    --depth: #212134;
    --text-shadow: black;
  }

  [data-finish='bronze'] {
    --metal: #87442b;
    --highlight: #fdceb2;
    --shade: #692f1f;
    --depth: #2f1606;
    --text-shadow: black;
  }

  [data-finish='platinum'] {
    --metal: #8384c7;
    --highlight: #f3ffff;
    --shade: #51628f;
    --depth: #16295b;
  }

  [data-finish='diamond'] {
    --metal: #12add9;
    --highlight: #b4eef2;
    --shade: #5e52cb;
    --depth: #1138b4;
  }

  .badge,
  .umbrella,
  .facet,
  .facet::after {
    width: 15em;
    height: 15em;
    border-radius: 50%;
  }

  .badge {
    position: relative;
    overflow: hidden;
    border: 0.1875em solid var(--depth);
    box-shadow:
      inset 0 0 0.625em var(--depth),
      inset 0 0.1875em 1.875em var(--metal),
      0 0 3.125em rgb(0 0 0 / 80%),
      0 1.875em 1.875em rgb(0 0 0 / 70%);
  }

  .badge::after {
    content: '';
    position: absolute;
    top: calc(50% - 8em);
    left: calc(50% - 8em);
    width: 16em;
    height: 16em;
    border-radius: 50%;
    box-shadow: 0 0 2.5em black;
  }

  .glossy {
    position: absolute;
    top: 0;
    right: 0;
    height: 200%;
    width: 50%;
    background: linear-gradient(to left, white, transparent);
    transform-origin: top right;
    transform: rotate(45deg);
    transform-style: preserve-3d;
  }

  .umbrella,
  .facet,
  .facet::after {
    position: absolute;
    top: calc(50% - 7.5em);
    left: calc(50% - 7.5em);
  }

  .umbrella {
    filter: blur(1em) brightness(1.5) saturate(1.2);
  }

  .facet,
  .facet:nth-child(n + 7)::after {
    clip: rect(0, 15em, 15em, 7.5em);
  }

  .facet::after,
  .facet:nth-child(n + 7) {
    clip: rect(0, 7.5em, 15em, 0);
  }

  .facet::after {
    content: '';
    background-color: var(--shade);
  }

  .facet:nth-child(1)::after {
    background-color: var(--metal);
    transform: rotate(30deg);
    z-index: 12;
  }

  .facet:nth-child(2)::after {
    background-color: var(--highlight);
    transform: rotate(60deg);
    z-index: 11;
  }

  .facet:nth-child(3)::after {
    transform: rotate(90deg);
    z-index: 10;
  }

  .facet:nth-child(4)::after {
    background-color: var(--depth);
    transform: rotate(120deg);
    z-index: 9;
  }

  .facet:nth-child(5)::after {
    background-color: var(--depth);
    transform: rotate(150deg);
    z-index: 8;
  }

  .facet:nth-child(6)::after {
    transform: rotate(180deg);
    z-index: 7;
  }

  .facet:nth-child(7)::after {
    background-color: var(--metal);
    transform: rotate(180deg);
  }

  .facet:nth-child(8)::after {
    background-color: var(--highlight);
    transform: rotate(210deg);
  }

  .facet:nth-child(9)::after {
    background-color: var(--metal);
    transform: rotate(240deg);
  }

  .facet:nth-child(10)::after {
    background-color: var(--highlight);
    transform: rotate(270deg);
  }

  .facet:nth-child(11)::after {
    transform: rotate(300deg);
  }

  .facet:nth-child(12)::after {
    transform: rotate(330deg);
  }

  .inner {
    position: absolute;
    top: calc(50% - 6em);
    left: calc(50% - 6em);
    width: 12em;
    height: 12em;
    border-radius: 50%;
    background: linear-gradient(to top, var(--depth), var(--metal));
    box-shadow: inset 0 1.875em 1.875em var(--depth);
    border: 0.125em solid var(--metal);
  }

  .tech {
    font-size: 6em;
    color: var(--metal);
    text-shadow: 1px -1px 1px var(--highlight), 0 0.042em 0.042em var(--text-shadow, var(--depth));
  }

  @media (prefers-reduced-motion: no-preference) {
    .badge {
      transition: filter 300ms ease-in-out;
    }
  }

  :global(.poster-card:has(:focus-visible)) .badge {
    filter: brightness(1.5);
  }

  @media (hover: hover) {
    :global(.poster-card:hover) .badge {
      filter: brightness(1.5);
    }
  }
</style>
