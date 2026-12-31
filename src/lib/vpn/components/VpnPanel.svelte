<script lang="ts">
  import { tick } from 'svelte';
  import { AlertCircle } from '@lucide/svelte';
  import CopyConfiguration from '$lib/pages/settings/CopyConfiguration.svelte';
  import { errorMessage } from '$lib/shared/errors';
  import VpnForm from '$lib/vpn/components/VpnForm.svelte';
  import { getVpn } from '$lib/vpn/store.svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/ui/alert';
  import { Button } from '$lib/ui/button';
  import { Spinner } from '$lib/ui/spinner';
  import { Switch } from '$lib/ui/switch';

  const vpn = getVpn();
  let root: HTMLElement;
  let mode = $state<'overview' | 'replace' | 'remove'>('overview');
  let failure = $state('');
  const status = $derived(vpn.status);
  const problem = $derived(failure || vpn.loadError || status?.error);

  async function show(next: typeof mode, target: string): Promise<void> {
    mode = next;
    failure = '';
    await tick();
    root.querySelector<HTMLElement>(`[data-focus="${target}"]`)?.focus();
  }

  async function run(action: () => Promise<unknown>): Promise<void> {
    if (vpn.busy) return;
    failure = '';
    try {
      await action();
      mode = 'overview';
    } catch (reason) {
      failure = errorMessage(reason);
    }
  }
</script>

<div bind:this={root} class="grid min-w-0 gap-4 text-sm">
  <p class="leading-relaxed text-(--text)/70">Downloads and uploads get their own WireGuard connection. Search, rooms and device sync keep using your normal connection.</p>

  {#if problem}
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>{status?.connection === 'blocked' ? 'Torrents are blocked' : 'The VPN has a problem'}</AlertTitle>
      <AlertDescription class="wrap-anywhere">
        <p>{problem}</p>
        {#if vpn.damaged}<Button size="sm" variant="ghost" class="mt-2" disabled={vpn.busy} onclick={() => void run(vpn.remove)}>Remove VPN</Button>
        {:else if status?.connection === 'blocked'}<Button size="sm" variant="ghost" class="mt-2" disabled={vpn.busy} onclick={() => void run(vpn.retry)}>Try again</Button>{/if}
      </AlertDescription>
    </Alert>
  {/if}

  {#if vpn.configured}
    <div class="grid min-w-0 gap-4 rounded-2xl bg-(--text)/5 p-4">
      <div class="flex items-center gap-4">
        <div class="min-w-0 flex-1">
          <label for="vpn-enabled" class="font-semibold">Use the VPN for torrents</label>
          <p id="vpn-connection" class="mt-1 text-xs leading-5 text-(--text)/65" aria-live="polite">{vpn.label}</p>
        </div>
        <Switch
          id="vpn-enabled" checked={status?.enabled ?? false} disabled={vpn.busy} aria-describedby="vpn-connection"
          onCheckedChange={enabled => void run(() => vpn.enable(enabled))}
        />
      </div>
      <p class="wrap-anywhere text-(--text)/75">{status?.name} · {status?.server}</p>
      {#if mode === 'remove'}
        <div class="grid gap-2" role="group" aria-label="Confirm removal">
          <p>Remove this VPN? Torrents will use your normal connection.</p>
          <div class="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" data-focus="cancel" data-mobile-back onclick={() => void show('overview', 'remove')}>Cancel</Button>
            <Button size="sm" variant="destructive" disabled={vpn.busy} onclick={() => void run(vpn.remove)}>Confirm removal</Button>
          </div>
        </div>
      {:else if mode === 'overview'}
        <div class="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" data-focus="replace" onclick={() => void show('replace', '')}>Replace</Button>
          <Button size="sm" variant="ghost" data-focus="remove" onclick={() => void show('remove', 'cancel')}>Remove</Button>
        </div>
      {/if}
    </div>
  {/if}

  {#if !status && !problem}
    <p class="flex items-center gap-2" role="status"><Spinner class="size-4" /> Loading the VPN…</p>
  {:else if !vpn.configured}
    <VpnForm onSaved={() => void show('overview', 'replace')} />
  {:else if mode === 'replace'}
    <VpnForm onSaved={() => void show('overview', 'replace')} onCancel={() => void show('overview', 'replace')} />
  {/if}

  <CopyConfiguration active store={vpn} configured={vpn.configured} subject="VPN" />
  <p class="text-xs leading-5 text-(--text)/60">If the VPN drops, torrents wait and never switch to your normal connection. Releases without a tracker cannot be found while the VPN is on. A playing episode pauses briefly when you switch.</p>
</div>
