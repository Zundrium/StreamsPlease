<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Check, Copy, Keyboard, QrCode, ScanLine, Wifi } from '@lucide/svelte';
  import CompareDevices from '$lib/nearby/CompareDevices.svelte';
  import NearbyBrowser from '$lib/nearby/NearbyBrowser.svelte';
  import { isDesktop, isTelevision } from '$lib/backend/invoke';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import PairingCode from '$lib/ui/media/PairingCode.svelte';
  import { getProfileSync } from '$lib/sync/session.svelte';

  const sync = getProfileSync();
  const disabled = $derived(!sync.ready || sync.busy);
  let entering = $state(false);
  let input = $state('');
  let copied = $state(false);
  let field = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (!sync.pairing) return;
    const timer = setTimeout(() => void sync.stopPairing(), sync.pairing.expiresIn * 1_000);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 2_000);
    return () => clearTimeout(timer);
  });

  onDestroy(() => {
    sync.finding = false;
    void sync.stopPairing();
  });

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(sync.pairing?.code ?? '');
      copied = true;
    } catch {
      field?.focus();
      field?.select();
    }
  }

  function join(event: SubmitEvent) {
    event.preventDefault();
    void sync.join(input.trim()).then(() => {
      if (sync.link) entering = false;
    });
  }
</script>

{#if sync.pairing && sync.nearby.prompt}
  <CompareDevices nearby={sync.nearby} kind="profile" />
  {#if sync.nearby.waiting}
    <Button variant="ghost" class="justify-self-center" data-mobile-back onclick={() => void sync.stopPairing()}>Cancel pairing</Button>
  {/if}
{:else if sync.pairing}
  <div class="flex flex-col items-center gap-4 rounded-2xl bg-(--text)/5 p-4 sm:flex-row sm:items-start">
    <PairingCode class="aspect-square h-auto w-48 max-w-full sm:w-56" modules={sync.pairing.modules} label="QR code to link your other device" />
    <div class="grid w-full min-w-0 gap-3">
      <p class="font-medium" role="status">{sync.nearby.name ? 'Visible as ' + sync.nearby.name : 'Waiting for your other device…'}</p>
      {#if sync.nearby.error}<p class="text-xs text-chart-5" role="alert">{sync.nearby.error}</p>{/if}
      <p class="text-xs leading-5 text-(--text)/65">
        {#if !sync.nearby.error}Choose <strong>My devices → Find nearby</strong> on your other device, or{/if}
        {sync.nearby.error ? 'Scan' : 'scan'} or enter this code. It expires in five minutes or after one use.
      </p>
      <div class="flex gap-2">
        <Input bind:ref={field} class="min-w-0 flex-1 font-mono text-xs" value={sync.pairing.code} readonly aria-label="Device code" onfocus={(event) => event.currentTarget.select()} />
        <Button variant="ghost" class="gap-1.5" onclick={copyCode}>
          {#if copied}<Check class="size-4" />Copied{:else}<Copy class="size-4" />Copy{/if}
        </Button>
      </div>
      <Button variant="ghost" class="justify-self-start" data-mobile-back onclick={() => sync.stopPairing()}>Cancel</Button>
    </div>
  </div>
{:else if sync.finding && !sync.link}
  <NearbyBrowser kind="profile" connect={target => sync.joinNearby(target)} {disabled} onCancel={() => (sync.finding = false)} />
{:else}
  <div class="flex flex-wrap gap-2 [&>button]:max-sm:grow {sync.link ? 'max-sm:basis-full' : ''}">
    <Button class="gap-2" {disabled} onclick={() => { entering = false; void sync.pair(); }}>
      <QrCode class="size-4" /> Add a device
    </Button>
    {#if !sync.link}
      <Button variant="ghost" class="gap-2" {disabled} onclick={() => { entering = false; sync.finding = true; }}>
        <Wifi class="size-4" /> Find nearby
      </Button>
    {/if}
    {#if !sync.link && !isDesktop() && !isTelevision()}
      <Button variant="ghost" class="gap-2" {disabled} onclick={() => sync.scan()}>
        <ScanLine class="size-4" /> Scan QR code
      </Button>
    {/if}
    {#if !sync.link}
      <Button variant="ghost" class="gap-2" {disabled} aria-expanded={entering} onclick={() => (entering = !entering)}>
        <Keyboard class="size-4" /> Enter code
      </Button>
    {/if}
  </div>
  {#if entering && !sync.link}
    <form class="grid gap-2" onsubmit={join}>
      <Label for="device-code">Code from your other device</Label>
      <div class="flex gap-2">
        <Input id="device-code" class="min-w-0 flex-1 font-mono text-xs" bind:value={input} placeholder="spdevice1:…" maxlength={160} autocomplete="off" spellcheck={false} />
        <Button type="submit" disabled={disabled || !input.trim()}>Link</Button>
      </div>
    </form>
  {/if}
{/if}
