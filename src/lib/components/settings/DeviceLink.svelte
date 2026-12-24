<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Check, Copy, Keyboard, QrCode, ScanLine } from '@lucide/svelte';
  import { isAndroid } from '$lib/backend';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { getProfileSync } from '$lib/sync/session.svelte';

  const QUIET_ZONE = 4;
  const sync = getProfileSync();
  const disabled = $derived(!sync.ready || sync.busy);
  let entering = $state(false);
  let input = $state('');
  let copied = $state(false);
  let field = $state<HTMLInputElement | null>(null);

  const size = $derived(Math.sqrt(sync.pairing?.modules.length ?? 0));
  const path = $derived([...sync.pairing?.modules ?? ''].map((dark, index) =>
    dark === '1' ? 'M' + index % size + ' ' + Math.floor(index / size) + 'h1v1h-1z' : '').join(''));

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

  onDestroy(() => void sync.stopPairing());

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

{#if sync.pairing}
  <div class="flex flex-col items-center gap-4 rounded-2xl bg-(--text)/5 p-4 sm:flex-row sm:items-start">
    <svg
      class="size-56 shrink-0 rounded-xl bg-white" shape-rendering="crispEdges" role="img" aria-label="QR code to link your other device"
      viewBox="{-QUIET_ZONE} {-QUIET_ZONE} {size + 2 * QUIET_ZONE} {size + 2 * QUIET_ZONE}"
    ><path d={path} fill="#000" /></svg>
    <div class="grid w-full min-w-0 gap-3">
      <p class="font-medium" role="status">Waiting for your other device…</p>
      <p class="text-xs leading-5 text-(--text)/65">
        On your other device, open Account settings → Account → Profile sync. Choose Scan QR code on Android or Enter code on a computer. This code works once and expires after five minutes.
      </p>
      <div class="flex gap-2">
        <Input bind:ref={field} class="min-w-0 flex-1 font-mono text-xs" value={sync.pairing.code} readonly aria-label="Device code" onfocus={(event) => event.currentTarget.select()} />
        <Button variant="ghost" class="gap-1.5" onclick={copyCode}>
          {#if copied}<Check class="size-4" />Copied{:else}<Copy class="size-4" />Copy{/if}
        </Button>
      </div>
      <Button variant="ghost" class="justify-self-start" onclick={() => sync.stopPairing()}>Cancel</Button>
    </div>
  </div>
{:else}
  <div class="flex flex-wrap gap-2">
    {#if !sync.link && isAndroid()}
      <Button class="gap-2" {disabled} onclick={() => sync.scan()}>
        <ScanLine class="size-4" /> Scan QR code
      </Button>
    {/if}
    <Button variant={sync.link || isAndroid() ? 'ghost' : 'default'} class="gap-2" {disabled} onclick={() => { entering = false; void sync.pair(); }}>
      <QrCode class="size-4" /> {sync.link ? 'Add a device' : 'Show QR code'}
    </Button>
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
