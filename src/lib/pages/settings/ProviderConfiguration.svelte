<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { AlertCircle, Eye, EyeOff, FileJson, RefreshCw } from '@lucide/svelte';
  import { isTelevision } from '$lib/backend/invoke';
  import CopyConfiguration from '$lib/pages/settings/CopyConfiguration.svelte';
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import { errorMessage } from '$lib/shared/errors';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import { Alert, AlertDescription, AlertTitle } from '$lib/ui/alert';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import { Spinner } from '$lib/ui/spinner';

  type Mode = 'overview' | 'change' | 'remove';
  type Task = 'save' | 'file' | 'refresh' | 'remove';

  let { active, focus }: { active: boolean; focus: boolean } = $props();

  const store = getProviderConfig();
  const updated = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
  let root: HTMLElement;
  let mode = $state<Mode>('overview');
  let url = $state('');
  let urlVisible = $state(false);
  let failure = $state('');
  let pending = $state<Task | null>(null);
  let status = $state('');
  let failed = $state<Task | null>(null);
  let picker = $state(isTelevision() ? undefined : true);
  const config = $derived(store.config);
  const problem = $derived(failure || store.error);
  const formProblem = $derived(config ? failure : problem);
  const problemTitle = $derived.by(() => {
    if (failed === 'file') return 'The file was not used';
    if (failed === 'remove') return 'The configuration was not removed';
    return config?.file ? 'The configuration could not be loaded' : 'The configuration was not refreshed';
  });
  const problemHint = $derived.by(() => {
    if (config?.file && config.error) return 'Choose a corrected file.';
    return failed === 'file' ? 'Your current configuration is still in use.' : 'The last working version is still in use.';
  });

  onMount(() => {
    if (focus) focusOn('url');
    if (isTelevision()) void store.canChoose().then((found) => (picker = found), () => undefined);
  });

  function focusOn(name: string): void {
    root.querySelector<HTMLElement>(`[data-focus="${name}"]`)?.focus();
  }

  async function show(next: Mode, target: string): Promise<void> {
    mode = next;
    url = '';
    failure = '';
    failed = null;
    urlVisible = false;
    await tick();
    const { activeElement } = document;
    if (activeElement === document.body || root?.contains(activeElement)) focusOn(target);
  }

  async function run(task: Task, action: () => Promise<boolean>): Promise<boolean> {
    if (store.busy) return false;
    pending = task;
    failure = status = '';
    failed = null;
    try {
      return await action();
    } catch (reason) {
      failure = errorMessage(reason);
      failed = task;
      return false;
    } finally {
      pending = null;
    }
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!url.trim() || !await run('save', () => store.set(url))) return;
    status = 'Provider configuration saved.';
    await show('overview', 'refresh');
  }

  async function choose(): Promise<void> {
    if (!await run('file', store.choose)) return;
    status = 'Provider configuration saved.';
    await show('overview', 'file');
  }

  async function refresh(): Promise<void> {
    if (await run('refresh', store.refresh) && !store.error) status = 'Provider configuration refreshed.';
  }

  async function remove(): Promise<void> {
    if (!await run('remove', store.remove)) return;
    status = 'Provider configuration removed.';
    await show('overview', 'url');
  }
</script>

{#snippet fileButton()}
  {#if picker}
    <Button variant="ghost" class="gap-2 aria-disabled:opacity-60" data-focus="file" aria-disabled={pending === 'file' || undefined} onclick={() => void choose()}>
      {#if pending === 'file'}<Spinner class="size-4" /> Opening…{:else}<FileJson class="size-4" /> Choose file{/if}
    </Button>
  {/if}
{/snippet}

{#snippet form()}
  <form class="flex flex-col gap-3 rounded-3xl bg-(--bg-elevated) p-5" novalidate onsubmit={save}>
    <Label for="provider-config-url">{config ? 'New configuration URL' : 'Configuration URL'}</Label>
    <div class="flex flex-col gap-3 sm:flex-row">
      <Input
        id="provider-config-url" data-focus="url" type="url" class="min-w-0 sm:flex-1"
        autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck={false} enterkeyhint="go"
        placeholder="https://" bind:value={url} readonly={pending === 'save'}
        aria-invalid={failed === 'save'}
        aria-describedby={formProblem ? 'provider-config-help provider-config-error' : 'provider-config-help'}
      />
      <div class="flex flex-wrap gap-2">
        <Button type="submit" class="gap-2 aria-disabled:opacity-60" disabled={!url.trim()} aria-disabled={pending === 'save' || undefined}>
          {#if pending === 'save'}<Spinner class="size-4 border-(--bg)/20 border-t-(--bg)" /> Loading…{:else}{config ? 'Save URL' : 'Add configuration'}{/if}
        </Button>
        {#if config}
          <Button variant="ghost" data-mobile-back={active || undefined} onclick={() => void show('overview', 'change')}>Cancel</Button>
        {:else}
          {@render fileButton()}
        {/if}
      </div>
    </div>
    <p id="provider-config-help" class="text-xs leading-5 text-(--text)/60">Enter an https link to a JSON provider configuration{picker && !config ? ' or choose a file on this device' : ''}.{picker !== false ? '' : ' This TV cannot open files. You can also link a device under My devices and copy its configuration.'}</p>
    {#if formProblem}
      <p id="provider-config-error" class="text-sm leading-6 text-red-600 wrap-anywhere dark:text-red-400" role="alert">
        {formProblem}{config ? ' Your current configuration is still in use.' : ''}
      </p>
    {/if}
  </form>
{/snippet}

{#snippet confirmation()}
  <div class="grid gap-2 rounded-2xl bg-(--text)/5 p-4 text-sm" role="group" aria-label="Confirm removal">
    <p>Remove this provider configuration?</p>
    <p class="text-xs leading-5 text-(--text)/70">Your library and watched progress stay. You need a configuration to find episodes.</p>
    <div class="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="ghost" data-focus="cancel" data-mobile-back={active || undefined} onclick={() => void show('overview', 'remove')}>Cancel</Button>
      <Button size="sm" variant="destructive" class="gap-1.5 aria-disabled:opacity-60" aria-disabled={pending === 'remove' || undefined} onclick={() => void remove()}>
        {#if pending === 'remove'}<Spinner class="size-3.5" /> Removing…{:else}Confirm removal{/if}
      </Button>
    </div>
  </div>
{/snippet}

{#snippet actions()}
  <div class="flex flex-wrap gap-2">
    {#if config?.url}
      <Button variant="ghost" class="gap-2 aria-disabled:opacity-60" data-focus="refresh" aria-disabled={pending === 'refresh' || undefined} onclick={() => void refresh()}>
        {#if pending === 'refresh'}<Spinner class="size-4" /> Refreshing…{:else}<RefreshCw class="size-4" /> Refresh{/if}
      </Button>
    {/if}
    <Button variant="ghost" data-focus="change" onclick={() => void show('change', 'url')}>Change URL</Button>
    {@render fileButton()}
    <Button variant="ghost" data-focus="remove" onclick={() => void show('remove', 'cancel')}>Remove</Button>
  </div>
{/snippet}

<SettingsSection
  id="provider-config-title" title="Provider configuration"
  description="StreamsPlease has no sources of its own, and you are responsible for the sources you add."
>
  <div bind:this={root} class="space-y-3">
    {#if store.loading}
      <p class="flex items-center gap-2 rounded-3xl bg-(--bg-elevated) p-5 text-sm" role="status"><Spinner class="size-4" /> Loading the provider configuration…</p>
    {:else if !config}
      {@render form()}
    {:else}
      <div class="flex flex-col gap-4 rounded-3xl bg-(--bg-elevated) p-5">
        <div>
          <strong class="block text-sm wrap-anywhere">{config.name}</strong>
          <p class="mt-1 text-xs leading-5 text-(--text)/60">
            {config.providers.length} {config.providers.length === 1 ? 'provider' : 'providers'} · Updated {updated.format(config.updatedAt)}
          </p>
          {#if config.url}
            <div class="mt-1 flex items-center gap-2">
              <p id="provider-config-address" class="min-w-0 text-sm break-all text-(--text)/75">{urlVisible ? config.url : `https://${new URL(config.url).host}/…`}</p>
              <Button variant="ghost" size="icon" class="bg-transparent" aria-controls="provider-config-address"
                aria-label={urlVisible ? 'Hide URL' : 'Show URL'} title={urlVisible ? 'Hide URL' : 'Show URL'}
                onclick={() => (urlVisible = !urlVisible)}>
                {#if urlVisible}<EyeOff class="size-4" />{:else}<Eye class="size-4" />{/if}
              </Button>
            </div>
          {:else}
            <p class="mt-1 text-sm wrap-anywhere text-(--text)/75">From a file · {config.file}</p>
          {/if}
        </div>
        {#if mode === 'remove'}{@render confirmation()}{:else if mode === 'overview'}{@render actions()}{/if}
      </div>
      {#if mode === 'change'}
        {@render form()}
      {:else if problem}
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>{problemTitle}</AlertTitle>
          <AlertDescription class="wrap-anywhere">{problem} {problemHint}</AlertDescription>
        </Alert>
      {/if}
    {/if}
    <CopyConfiguration {active} {store} configured={Boolean(config)} />
    <p class="sr-only" role="status">{status}</p>
  </div>
</SettingsSection>
