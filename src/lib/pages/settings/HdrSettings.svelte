<script lang="ts">
  import { onMount } from 'svelte';
  import { isAndroid, isTauri, isWindows, openDisplaySettings } from '$lib/backend/invoke';
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import type { HdrDisplay } from '$lib/settings/hdr.svelte';
  import { Button } from '$lib/ui/button';
  import { Switch } from '$lib/ui/switch';

  let { display, preferHdr, onHdrChange }: {
    display: HdrDisplay;
    preferHdr: boolean;
    onHdrChange: (enabled: boolean) => void;
  } = $props();

  let settingsUnavailable = $state(false);
  const status = $derived.by(() => {
    const formats = display.formats;
    if (formats === undefined) return 'Checking this display…';
    if (!isTauri()) return formats?.length ? 'Simulating an HDR display in preview.' : 'HDR detection requires the installed app.';
    if (formats === null) return 'Couldn’t check this display. Using standard releases.';
    if (isAndroid()) return formats.length
      ? 'Available on this device · ' + formats.map(format => format.toUpperCase()).join(' · ')
      : 'This display and decoder don’t report HDR support.';
    if (formats.length) return 'Windows HDR is active on this display.';
    if (isWindows()) return 'HDR is inactive. Turn on “Use HDR” in Windows if your display supports it.';
    return 'HDR is unavailable on this display.';
  });

  onMount(() => {
    const media = window.matchMedia('(dynamic-range: high)');
    const refresh = () => void display.refresh();
    refresh();
    window.addEventListener('focus', refresh);
    media.addEventListener('change', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      media.removeEventListener('change', refresh);
    };
  });
</script>

<SettingsSection
  id="hdr-title" title="High dynamic range"
  description="On compatible displays, search general providers for HDR first, even at a higher resolution. Anime searches stay the same."
>
  <div class="flex items-center gap-4 rounded-3xl bg-(--bg-elevated) px-5 py-4">
    <div class="min-w-0 flex-1">
      <label for="prefer-hdr" class="text-sm font-semibold">Prefer HDR on this device</label>
      <p id="hdr-selection" class="mt-1 text-xs leading-5 text-(--text)/65">
        Skip HDR releases with zero listed seeders. Once loading starts, only you can switch releases.
      </p>
      <p id="hdr-status" class="mt-1 text-xs leading-5 text-(--text)/65" aria-live="polite">{status}</p>
    </div>
    <Switch id="prefer-hdr" checked={preferHdr} onCheckedChange={onHdrChange} aria-describedby="hdr-selection hdr-status" />
  </div>
  {#if isWindows() && display.formats !== undefined && !display.formats?.length}
    {#if settingsUnavailable}
      <p class="mt-3 text-sm" role="status">Open Settings → System → Display in Windows.</p>
    {:else}
      <Button class="mt-3" variant="ghost" onclick={() => openDisplaySettings().catch(() => { settingsUnavailable = true; })}>
        Open Windows display settings
      </Button>
    {/if}
  {/if}
</SettingsSection>
