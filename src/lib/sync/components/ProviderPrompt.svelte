<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { ProviderPrompt } from '$lib/sync/provider-prompt.svelte';
  import { Button } from '$lib/ui/button';
  import { Card } from '$lib/ui/card';
  import { Spinner } from '$lib/ui/spinner';

  let { prompt }: { prompt: ProviderPrompt } = $props();
  const { device, offer } = untrack(() => prompt);
  let dialog: HTMLDialogElement;
  let primary = $state<HTMLButtonElement | null>(null);
  const copying = $derived(prompt.phase === 'copying');
  const done = $derived(prompt.phase === 'done');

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
    <h2 id="provider-prompt-title" class="text-xl font-semibold tracking-tight wrap-anywhere">Use the provider configuration from {device?.name}?</h2>
    <div id="provider-prompt-offer" class="rounded-2xl bg-(--text)/5 p-4">
      <strong class="block text-sm wrap-anywhere">{offer?.name}</strong>
      <p class="mt-1 text-xs leading-5 text-(--text)/60">{offer?.providers} {offer?.providers === 1 ? 'provider' : 'providers'}</p>
    </div>
    <p class="text-sm leading-6 text-(--text)/70 empty:hidden" role="status">{copying ? 'Copying and checking the configuration…' : done ? 'The configuration is ready to use.' : ''}</p>
    {#if prompt.error}
      <p class="text-sm leading-6 text-red-600 wrap-anywhere dark:text-red-400" role="alert">{prompt.error}</p>
    {/if}
    <div class="flex flex-wrap justify-end gap-2 [&>button]:max-sm:grow">
      {#if !done}
        <Button variant="ghost" disabled={copying} onclick={() => prompt.dismiss()}>Not now</Button>
      {/if}
      <Button bind:ref={primary} class="gap-2 aria-disabled:opacity-60" aria-disabled={copying || undefined}
        onclick={() => { if (done) prompt.dismiss(); else void prompt.copy(); }}>
        {#if copying}<Spinner class="size-4 border-(--bg)/20 border-t-(--bg)" /> Copying…{:else if done}Done{:else if prompt.phase === 'failed'}Try again{:else}Use configuration{/if}
      </Button>
    </div>
  </Card>
</dialog>
