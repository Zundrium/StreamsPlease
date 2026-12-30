<script lang="ts">
  import { ChevronDown, Cloud, FilePlus2, FolderOpen } from '@lucide/svelte';
  import { isTauri } from '$lib/backend/invoke';
  import { getProfileSync } from '$lib/sync/session.svelte';
  import { Button } from '$lib/ui/button';

  const sync = getProfileSync();
  const disabled = $derived(!sync.ready || sync.busy);
  let open = $state(false);
</script>

<Button variant="option" class="gap-3 rounded-2xl p-3" aria-expanded={open} onclick={() => (open = !open)}>
  <Cloud class="size-5 text-(--text)/65" />
  <span class="flex-1 font-medium">Sync through a file</span>
  <ChevronDown class="size-4 text-(--text)/55 {open ? 'rotate-180' : ''}" />
</Button>
{#if open}
  <div class="grid gap-3 px-3 py-1" {@attach (element) => element.scrollIntoView({ block: 'nearest' })}>
    <p class="text-xs leading-5 text-(--text)/70">
      {#if isTauri()}
        Create a private file in your Google Drive folder and open it on the other device.
        Your devices can sync at different times. The file contains your viewing history.
      {:else}
        Browser preview uses a temporary file in memory. Real sync is available in the installed app.
      {/if}
    </p>
    <div class="flex flex-wrap gap-2">
      <Button variant="ghost" size="sm" class="gap-2" {disabled} onclick={() => sync.connect(true)}>
        <FilePlus2 class="size-4" /> Create profile file
      </Button>
      <Button variant="ghost" size="sm" class="gap-2" {disabled} onclick={() => sync.connect(false)}>
        <FolderOpen class="size-4" /> Open existing file
      </Button>
    </div>
  </div>
{/if}
