<script lang="ts">
  import logo from '$lib/assets/logo.png';

  let { connected, receiving }: { connected: boolean; receiving: boolean } = $props();

  const paths = [
    'M0 56 C62 53 89 92 147 74 S220 38 282 65',
    'M0 84 C57 82 100 48 147 59 S226 99 282 70',
    'M0 61 C73 67 94 52 151 64 S206 78 282 68',
    'M0 78 C80 82 110 86 166 62 S221 57 282 69'
  ];
</script>

<div class="streams" class:connected class:receiving aria-hidden="true">
  {#each ['left', 'right'] as side}
    <svg class="ribbons {side}" viewBox="0 0 282 140" preserveAspectRatio="none" fill="none">
      {#each paths as path, index}
        <path d={path} stroke="currentColor" opacity={0.38 - index * 0.07} />
        <path d={path} class="piece" pathLength="100" style:--lane={index} />
      {/each}
    </svg>
  {/each}
  <div class="mark">
    <svg viewBox="0 0 144 144" fill="none">
      <circle cx="72" cy="72" r="64" stroke="#fd5545" opacity=".23" stroke-dasharray="1 5" stroke-width="3" />
      <g class="brush">
        <path fill="#fa3028" d="M7 72C5 32 41 2 78 7C48 5 15 34 12 62L10 56L7 72ZM137 72C139 112 103 142 66 137C96 139 129 110 132 82L134 88L137 72Z" />
        <path d="M11 45A67 67 0 0 1 101 12M133 99A67 67 0 0 1 43 132" stroke="#ff6454" stroke-linecap="round" />
        <path d="M32 23L45 13M112 121L99 131" stroke="#ff9881" stroke-width="2" />
      </g>
      <g class="tracer" stroke="#ffaba0" stroke-linecap="round">
        <path d="M8 72a64 64 0 0 1 7-29" />
        <circle cx="15" cy="43" r="2" fill="white" />
      </g>
    </svg>
    <img src={logo} width="192" height="125" alt="" draggable="false" />
  </div>
</div>

<style>
  .streams {
    --diameter: clamp(6.75rem, 17vh, 9.5rem);
    --period: 3.4s;
    width: 100%;
    height: var(--diameter);
    position: relative;
    isolation: isolate;
    color: #ff453a;
  }

  .connected { --period: 2.4s; }
  .receiving { --period: 1.65s; }

  .streams::before {
    content: '';
    position: absolute;
    inset: -85% 0;
    background: radial-gradient(ellipse closest-side, #ec282039, #9f151413 54%, transparent);
    z-index: -1;
  }

  .ribbons {
    position: absolute;
    height: 100%;
    width: calc(50% - var(--diameter) * .39);
    mask-image: linear-gradient(90deg, transparent, black 62%, black 93%, transparent);
  }

  .left { left: 0; }
  .right { right: 0; transform: scale(-1); }
  .piece {
    stroke: #fe4738;
    stroke-dasharray: 6 94;
    stroke-dashoffset: calc(-20 * var(--lane));
    stroke-linecap: round;
    opacity: .7;
  }

  .piece:nth-child(4n) { stroke: #ffafa1; stroke-dasharray: 1 99; stroke-width: 2; }

  .mark {
    margin: auto;
    width: var(--diameter);
    position: relative;
  }

  .mark img { position: absolute; width: 89%; left: 6%; top: 21%; }
  .mark svg { display: block; width: 100%; }
  .brush, .tracer { transform-origin: center; }

  @media (prefers-reduced-motion: no-preference) {
    .brush { animation: sweep 2.2s linear infinite; }
    .tracer { animation: sweep 3.8s linear infinite reverse; }
    .piece { animation: stream var(--period) linear infinite; animation-delay: calc(-.83s * var(--lane)); }
    .right .piece { animation-delay: calc(-1.3s - .79s * var(--lane)); }
  }

  @keyframes sweep { to { transform: rotate(360deg); } }
  @keyframes stream { from { stroke-dashoffset: 6; } to { stroke-dashoffset: -94; } }

  @media (height < 43rem) {
    .streams { --diameter: 5.5rem; }
  }

  @container (height < 29rem) {
    .streams { --diameter: 4.25rem; }
  }
</style>
