<script lang="ts">
  import { RefreshCw } from '@lucide/svelte';
  import SettingsSection from '$lib/components/settings/SettingsSection.svelte';
  import { Button } from '$lib/components/ui/button';
  import { isAndroid } from '$lib/backend';

  let { appVersion, onCheck }: { appVersion?: string; onCheck: () => Promise<boolean> } = $props();

  const releasesUrl = 'https://github.com/Zundrium/StreamsPlease/releases/latest';
  let checking = $state(false);
  let result = $state('');

  async function check(): Promise<void> {
    checking = true;
    result = '';
    if (!(await onCheck())) result = 'You have the latest version.';
    checking = false;
  }
</script>

<SettingsSection id="app-updates-title" title="App updates" description="Nothing is downloaded until you agree.">
  <div class="flex flex-col gap-4 rounded-3xl bg-(--bg-elevated) px-5 py-5 sm:flex-row sm:items-center">
    <span class="min-w-0 flex-1">
      <strong class="block text-sm">StreamsPlease {appVersion ?? ''}</strong>
      <small class="mt-1 block leading-5 text-(--text)/60" role="status">{result}</small>
    </span>
    {#if isAndroid()}
      <Button variant="ghost" class="self-start sm:self-auto" href={releasesUrl} target="_blank" rel="noopener noreferrer">Check for updates</Button>
    {:else}
      <Button variant="ghost" class="gap-2 self-start sm:self-auto" disabled={checking} onclick={() => void check()}>
        <RefreshCw class="size-4 {checking ? 'motion-safe:animate-spin' : ''}" />
        {checking ? 'Checking…' : 'Check for updates'}
      </Button>
    {/if}
  </div>
</SettingsSection>
