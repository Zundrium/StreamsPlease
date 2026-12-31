<script lang="ts">
  import { tick } from 'svelte';
  import { errorMessage } from '$lib/shared/errors';
  import { getProfileSync } from '$lib/sync/session.svelte';
  import type { LinkedDevice } from '$lib/sync/types';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';

  type Store = { readonly busy: boolean; copy: (device: string) => Promise<boolean> };

  let { active, store, configured, subject = 'configuration' }: {
    active: boolean;
    store: Store;
    configured: boolean;
    subject?: 'configuration' | 'VPN';
  } = $props();
  const title = $derived(`copy-${subject.toLowerCase()}-title`);
  const sync = getProfileSync();
  const devices = $derived(sync.link?.devices ?? []);
  let list = $state<HTMLUListElement>();
  let confirming = $state('');
  let pending = $state('');
  let result = $state.raw<{ device: string; error?: string } | null>(null);

  async function confirm(device: string, next: string): Promise<void> {
    confirming = next;
    await tick();
    list?.querySelector<HTMLElement>(`[data-device="${device}"] button`)?.focus();
  }

  async function copy({ id }: LinkedDevice): Promise<void> {
    if (store.busy) return;
    pending = id;
    result = null;
    try {
      await store.copy(id);
      result = { device: id };
    } catch (reason) {
      result = { device: id, error: errorMessage(reason) };
    } finally {
      pending = '';
    }
  }

  function choose(device: LinkedDevice): void {
    if (store.busy) return;
    result = null;
    void (configured ? confirm(device.id, device.id) : copy(device));
  }

  function replace(device: LinkedDevice): void {
    void copy(device);
    void confirm(device.id, '');
  }
</script>

{#if devices.length}
  <div class="grid gap-3 rounded-3xl bg-(--bg-elevated) p-5">
    <h3 id={title} class="text-sm font-semibold">Copy from another device</h3>
    <ul bind:this={list} class="grid gap-3" aria-labelledby={title}>
      {#each devices as device (device.id)}
        <li class="grid gap-2" data-device={device.id}>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="min-w-0 text-sm wrap-anywhere">{device.name}</span>
            {#if confirming !== device.id}
              <Button size="sm" variant="ghost" class="gap-1.5 aria-disabled:opacity-60" aria-label={`Copy ${subject} from ${device.name}`}
                aria-disabled={store.busy || undefined} onclick={() => choose(device)}>
                {#if pending === device.id}<Spinner class="size-3.5" /> Copying…{:else}Copy {subject}{/if}
              </Button>
            {/if}
          </div>
          {#if confirming === device.id}
            <div class="grid gap-2 rounded-2xl bg-(--text)/5 p-4 text-sm" role="group" aria-label="Confirm replacement">
              <p class="wrap-anywhere">Replace your current {subject} with the one from {device.name}?</p>
              <div class="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" data-mobile-back={active || undefined} onclick={() => void confirm(device.id, '')}>Cancel</Button>
                <Button size="sm" onclick={() => replace(device)}>Replace {subject}</Button>
              </div>
            </div>
          {/if}
          {#if result?.device === device.id}
            <p class="text-xs leading-5 wrap-anywhere {result.error ? 'text-red-600 dark:text-red-400' : 'text-(--text)/70'}" role={result.error ? 'alert' : 'status'}>
              {result.error ?? `${subject[0].toUpperCase()}${subject.slice(1)} copied.`}
            </p>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/if}
