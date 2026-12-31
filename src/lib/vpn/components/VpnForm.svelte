<script lang="ts">
  import { onMount } from 'svelte';
  import { Eye, EyeOff, FileKey } from '@lucide/svelte';
  import { callBackend, isTelevision } from '$lib/backend/invoke';
  import { errorMessage } from '$lib/shared/errors';
  import { getVpn } from '$lib/vpn/store.svelte';
  import { emptyDraft } from '$lib/vpn/types';
  import { Button } from '$lib/ui/button';
  import ChoiceGroup from '$lib/ui/choice-group/ChoiceGroup.svelte';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import { Spinner } from '$lib/ui/spinner';

  let { onSaved, onCancel }: { onSaved: () => void; onCancel?: () => void } = $props();

  const vpn = getVpn();
  const sources = [
    { value: 'file', label: 'Configuration file', description: 'Use the .conf of your VPN' },
    { value: 'manual', label: 'Enter manually', description: 'Fill in the server yourself' }
  ] as const;
  const text = { autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: false } as const;
  let source = $state<'file' | 'manual'>(isTelevision() ? 'manual' : 'file');
  let picker = $state(!isTelevision());
  let draft = $state(emptyDraft());
  let keyVisible = $state(false);
  let failure = $state('');
  const complete = $derived([draft.privateKey, draft.publicKey, draft.endpoint, draft.address].every(value => value.trim()));

  onMount(() => {
    if (isTelevision()) void callBackend('provider_config_can_choose').then(found => (picker = found), () => undefined);
  });

  async function attempt(action: () => Promise<void>): Promise<void> {
    if (vpn.busy) return;
    failure = '';
    try {
      await action();
    } catch (reason) {
      failure = errorMessage(reason);
    }
  }

  const choose = () => attempt(async () => {
    const chosen = await vpn.choose();
    if (chosen) draft = { ...chosen, privateKey: chosen.privateKey || draft.privateKey };
  });

  function save(event: SubmitEvent): void {
    event.preventDefault();
    if (complete) void attempt(async () => {
      if (await vpn.set($state.snapshot(draft))) onSaved();
    });
  }
</script>

<form class="grid min-w-0 gap-4" novalidate onsubmit={save}>
  {#if picker}
    <ChoiceGroup label="Server details" options={sources} value={source} onSelect={value => (source = value)} />
  {/if}

  {#if source === 'file'}
    <div class="flex flex-wrap items-center gap-3 rounded-2xl bg-(--text)/5 p-4">
      <p class="min-w-0 flex-1 text-xs leading-5 wrap-anywhere text-(--text)/70" role="status">
        {#if draft.endpoint}
          <strong class="block text-sm text-(--text)">{draft.name || 'WireGuard'}</strong>{draft.endpoint}
        {:else}
          Download a WireGuard file from your VPN provider. Any provider with WireGuard works.
        {/if}
      </p>
      <Button variant="ghost" class="gap-2" disabled={vpn.busy} onclick={() => void choose()}>
        <FileKey class="size-4" /> {draft.endpoint ? 'Choose another file' : 'Choose file'}
      </Button>
    </div>
  {:else}
    <div class="grid gap-2">
      <Label for="vpn-endpoint">Server and port</Label>
      <Input id="vpn-endpoint" {...text} placeholder="nl.example.com:51820" bind:value={draft.endpoint} readonly={vpn.busy} />
    </div>
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="grid content-start gap-2">
        <Label for="vpn-address">Address</Label>
        <Input id="vpn-address" {...text} placeholder="10.14.0.2/16" bind:value={draft.address} readonly={vpn.busy} />
      </div>
      <div class="grid content-start gap-2">
        <Label for="vpn-dns">DNS (optional)</Label>
        <Input id="vpn-dns" {...text} placeholder="1.1.1.1" bind:value={draft.dns} readonly={vpn.busy} />
      </div>
    </div>
  {/if}

  <div class="grid gap-2">
    <Label for="vpn-private-key">Private key</Label>
    <div class="flex gap-2">
      <Input id="vpn-private-key" {...text} type={keyVisible ? 'text' : 'password'} class="min-w-0 flex-1 font-mono text-xs"
        bind:value={draft.privateKey} readonly={vpn.busy} aria-describedby="vpn-private-help" />
      <Button variant="ghost" size="icon" class="bg-transparent" aria-label={keyVisible ? 'Hide private key' : 'Show private key'}
        onclick={() => (keyVisible = !keyVisible)}>
        {#if keyVisible}<EyeOff class="size-4" />{:else}<Eye class="size-4" />{/if}
      </Button>
    </div>
    <p id="vpn-private-help" class="text-xs leading-5 text-(--text)/60">Your own key from the key pair, under [Interface] in the file.</p>
  </div>
  <div class="grid gap-2">
    <Label for="vpn-public-key">Server public key</Label>
    <Input id="vpn-public-key" {...text} class="font-mono text-xs" bind:value={draft.publicKey} readonly={vpn.busy} aria-describedby="vpn-public-help" />
    <p id="vpn-public-help" class="text-xs leading-5 text-(--text)/60">The key of the server, under [Peer] in the file. This is not the public key of your own pair.</p>
  </div>

  {#if failure}
    <p class="leading-6 text-red-600 wrap-anywhere dark:text-red-400" role="alert">{failure}</p>
  {/if}
  <div class="flex flex-wrap justify-end gap-2">
    {#if onCancel}<Button variant="ghost" data-mobile-back onclick={onCancel}>Cancel</Button>{/if}
    <Button type="submit" class="gap-2" disabled={!complete || vpn.busy}>{#if vpn.busy}<Spinner class="size-4" />{/if}Save VPN</Button>
  </div>
</form>
