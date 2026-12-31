<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { ProviderPrompt } from '$lib/sync/provider-prompt.svelte';
  import { Button } from '$lib/ui/button';
  import { Card } from '$lib/ui/card';
  import { Spinner } from '$lib/ui/spinner';
  import { Switch } from '$lib/ui/switch';

  let { prompt }: { prompt: ProviderPrompt } = $props();
  const { device, offer, vpnOffer } = untrack(() => prompt);
  const both = Boolean(offer && vpnOffer);
  const subject = both ? 'setup' : vpnOffer ? 'VPN' : 'provider configuration';
  const action = both ? 'Use selected' : vpnOffer ? 'Use VPN' : 'Use configuration';
  let dialog: HTMLDialogElement;
  let primary = $state<HTMLButtonElement | null>(null);
  const copying = $derived(prompt.phase === 'copying');
  const done = $derived(prompt.phase === 'done');
  const empty = $derived(both && !prompt.useProviders && !prompt.useVpn);
  const progress = $derived.by(() => {
    if (copying) return vpnOffer ? 'Copying…' : 'Copying and checking the configuration…';
    if (!done) return '';
    return vpnOffer && prompt.useVpn
      ? 'Torrents now use the VPN.'
      : 'The configuration is ready to use.';
  });

  onMount(() => {
    let previous: Element | null = null;
    // The closing devices panel returns focus first.
    const frame = requestAnimationFrame(() => {
      previous = document.activeElement;
      dialog.showModal();
      primary?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      dialog.close();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  });

  function cancel(event: Event): void {
    event.preventDefault();
    prompt.dismiss();
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="provider-prompt-title" aria-describedby="provider-prompt-offer"
  class="m-auto max-h-[90dvh] w-[min(30rem,92vw)] overflow-auto overscroll-contain rounded-3xl bg-transparent p-0 text-(--text) shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
  oncancel={cancel}
  onkeydown={(event) => { if (event.key === 'Escape') cancel(event); }}
>
  <Card class="gap-4 p-5 sm:p-7">
    <h2 id="provider-prompt-title" class="text-xl font-semibold tracking-tight wrap-anywhere">Use the {subject} from {device?.name}?</h2>
    <div id="provider-prompt-offer" class="grid gap-3 rounded-2xl bg-(--text)/5 p-4">
      {#if offer}
        <div class="flex items-center gap-4">
          <div class="min-w-0 flex-1">
            <strong class="block text-sm wrap-anywhere">{offer.name}</strong>
            <p class="mt-1 text-xs leading-5 text-(--text)/60">{offer.providers} {offer.providers === 1 ? 'provider' : 'providers'}</p>
          </div>
          {#if both}<Switch bind:checked={prompt.useProviders} disabled={copying || done} aria-label="Use the provider configuration" />{/if}
        </div>
      {/if}
      {#if vpnOffer}
        <div class="flex items-center gap-4">
          <div class="min-w-0 flex-1">
            <strong class="block text-sm wrap-anywhere">VPN · {vpnOffer.name}</strong>
            <p class="mt-1 text-xs leading-5 text-(--text)/60 wrap-anywhere">{vpnOffer.server}. This copies the private key to this device.</p>
          </div>
          {#if both}<Switch bind:checked={prompt.useVpn} disabled={copying || done} aria-label="Use the VPN" />{/if}
        </div>
      {/if}
    </div>
    <p class="text-sm leading-6 text-(--text)/70 empty:hidden" role="status">{progress}</p>
    {#if prompt.error}
      <p class="text-sm leading-6 text-red-600 wrap-anywhere dark:text-red-400" role="alert">{prompt.error}</p>
    {/if}
    <div class="flex flex-wrap justify-end gap-2 [&>button]:max-sm:grow">
      {#if !done}
        <Button variant="ghost" disabled={copying} onclick={() => prompt.dismiss()}>Not now</Button>
      {/if}
      <Button bind:ref={primary} class="gap-2 aria-disabled:opacity-60" aria-disabled={copying || undefined} disabled={empty}
        onclick={() => { if (done) prompt.dismiss(); else void prompt.copy(); }}>
        {#if copying}<Spinner class="size-4 border-(--bg)/20 border-t-(--bg)" /> Copying…{:else if done}Done{:else if prompt.phase === 'failed'}Try again{:else}{action}{/if}
      </Button>
    </div>
  </Card>
</dialog>
