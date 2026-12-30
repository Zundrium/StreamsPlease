<script lang="ts">
  import { onMount } from 'svelte';
  import { Check, Copy, Keyboard, QrCode, ScanLine } from '@lucide/svelte';
  import NearbyBrowser from '$lib/nearby/NearbyBrowser.svelte';
  import { isDesktop, isTelevision } from '$lib/backend/invoke';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import PairingCode from '$lib/ui/media/PairingCode.svelte';
  import { getProfileSync } from '$lib/sync/session.svelte';

  const sync = getProfileSync();
  const tv = isTelevision();
  const disabled = $derived(!sync.linkable || sync.joining);
  let view = $state<'code' | 'entry' | null>(null);
  let input = $state('');
  let copied = $state(false);
  let field = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 2_000);
    return () => clearTimeout(timer);
  });

  function followVisibility() {
    void (document.hidden ? sync.stopPairing() : sync.discover());
  }

  onMount(() => {
    sync.nearby.message = '';
    followVisibility();
    return () => void sync.stopPairing();
  });

  const toggle = (next: 'code' | 'entry') => (view = view === next ? null : next);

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
      if (!sync.nearby.message) view = null;
    });
  }
</script>

<svelte:document onvisibilitychange={followVisibility} />

<NearbyBrowser
  nearby={sync.nearby} joining={sync.joining} stopped={sync.linkable && !sync.offering}
  connect={target => sync.joinNearby(target)}
  onCancel={() => void sync.cancelPairing()} onRetry={() => void sync.retryPairing()}
/>
<section class="grid min-w-0 gap-3 border-t border-(--text)/10 pt-4" aria-label="Use a QR code instead" hidden={Boolean(sync.nearby.prompt)}>
  <h3 class="font-semibold">Use a QR code instead</h3>
  <div class="flex flex-wrap gap-2 [&>button]:max-sm:grow">
    <Button variant="ghost" class="gap-2" disabled={!sync.linkable} aria-expanded={view === 'code'} onclick={() => toggle('code')}>
      <QrCode class="size-4" /> {view === 'code' ? 'Hide QR code' : 'Show QR code'}
    </Button>
    {#if !isDesktop() && !tv}
      <Button variant="ghost" class="gap-2" {disabled} onclick={() => sync.scan()}>
        <ScanLine class="size-4" /> Scan QR code
      </Button>
    {/if}
    <Button variant="ghost" class="gap-2" disabled={!sync.linkable} aria-expanded={view === 'entry'} onclick={() => toggle('entry')}>
      <Keyboard class="size-4" /> Enter code
    </Button>
  </div>
  {#if view === 'code' && sync.pairing}
    <div class="grid justify-items-center gap-3" {@attach element => element.scrollIntoView({ block: 'nearest' })}>
      <PairingCode
        width={tv ? 'min(100%, max(16rem, 64vmin))' : 'min(100%, 20rem)'}
        modules={sync.pairing.modules} label="QR code to link your other device"
      />
      <p class="max-w-96 text-center leading-relaxed text-(--text)/70">
        Scan this code with your phone. Open <strong>My devices</strong> there and choose <strong>Scan QR code</strong>.
        {#if !tv}On a computer or TV, choose <strong>Enter code</strong>.{/if}
      </p>
      <div class="flex w-full min-w-0 gap-2">
        <Input bind:ref={field} class="min-w-0 flex-1 font-mono text-xs" value={sync.pairing.code} readonly aria-label="Device code" onfocus={(event) => event.currentTarget.select()} />
        <Button variant="ghost" class="gap-1.5" onclick={copyCode}>
          {#if copied}<Check class="size-4" />Copied{:else}<Copy class="size-4" />Copy{/if}
        </Button>
      </div>
    </div>
  {:else if view === 'code'}
    <p role="status" class="text-(--text)/70">{sync.offering ? 'Preparing the QR code…' : 'No QR code is available. Choose Try again.'}</p>
  {:else if view === 'entry'}
    <form class="grid gap-2" onsubmit={join}>
      <Label for="device-code">Code from your other device</Label>
      <div class="flex gap-2">
        <Input id="device-code" class="min-w-0 flex-1 font-mono text-xs" bind:value={input} placeholder="spdevice1:…" maxlength={160} autocomplete="off" spellcheck={false} />
        <Button type="submit" disabled={disabled || !input.trim()}>Link</Button>
      </div>
    </form>
  {/if}
</section>
