<script lang="ts">
  import { tick } from 'svelte';
  import { detectTelevision } from '$lib/backend/invoke';
  import logo from '$lib/assets/logo.png';
  import { Spinner } from '$lib/ui/spinner';

  const application = detectTelevision().then(() => import('$lib/app/StreamsPleaseApp.svelte'));
  let screen = $state<'app' | 'switching' | 'pairing'>('app');
  let paired = $state(false);

  // Each screen owns the native room session, so the next one waits until the last has closed it.
  async function show(next: 'app' | 'pairing', closed: () => Promise<void>) {
    screen = 'switching';
    paired = true;
    await tick();
    await closed();
    screen = next;
  }
</script>

<svelte:head>
  <title>StreamsPlease</title>
  <link rel="icon" type="image/png" href={logo} />
  <meta
    name="description"
    content="A local Tauri BitTorrent media player with mpv and an anime catalog."
  />
</svelte:head>

{#if screen === 'switching'}
  <div class="grid h-dvh place-items-center bg-(--bg)"><Spinner class="size-10" /></div>
{:else if screen === 'pairing'}
  {#await import('$lib/pages/television/TvPage.svelte') then { default: TvPage }}
    <TvPage onExit={closed => void show('app', closed)} />
  {/await}
{:else}
  {#await application then { default: Application }}
    <Application view={paired ? 'player' : 'library'} onPairTv={closed => void show('pairing', closed)} />
  {/await}
{/if}
