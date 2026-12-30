<script lang="ts">
  import { detectTelevision } from '$lib/backend/invoke';
  import logo from '$lib/assets/logo.png';

  const application = detectTelevision().then(() => import('$lib/app/StreamsPleaseApp.svelte'));
</script>

<svelte:head>
  <title>StreamsPlease</title>
  <link rel="icon" type="image/png" href={logo} />
  <meta
    name="description"
    content="A local Tauri BitTorrent media player with mpv and an anime catalog."
  />
</svelte:head>

{#await application then { default: Application }}
  <Application />
{/await}
