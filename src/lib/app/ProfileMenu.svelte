<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import { Check, UserRoundCog } from '@lucide/svelte';
  import type { ProfileChoices } from '$lib/library/profile-types';
  import ProfileAvatar from '$lib/social/components/ProfileAvatar.svelte';
  import { getTogether } from '$lib/social/context';
  import { errorMessage } from '$lib/shared/errors';
  import { Button } from '$lib/ui/button';

  let { profiles, onManage }: { profiles: ProfileChoices; onManage: () => void } = $props();

  const itemClass = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 text-sm outline-none data-highlighted:bg-(--text)/8 [[data-television]_&]:-outline-offset-3!';
  const { social } = getTogether();
  let managing = false;

  function select(id: string): void {
    try {
      profiles.select(id);
    } catch (reason) {
      social.notify(errorMessage(reason), true);
    }
  }

  function closed(event: Event): void {
    if (!managing) return;
    managing = false;
    event.preventDefault();
    onManage();
  }
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button {...props} data-slot="select-trigger" variant="ghost" size="icon" class="bg-transparent"
        aria-label={`Profile: ${profiles.active.name}`} title={`Profile · ${profiles.active.name}`}>
        <ProfileAvatar profile={profiles.active} class="size-7" />
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal>
    <DropdownMenu.Content
      align="end" sideOffset={6} collisionPadding={8} onCloseAutoFocus={closed} aria-label="Profiles"
      class="z-50 max-h-(--bits-dropdown-menu-content-available-height) w-64 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-2xl bg-(--bg-elevated) p-1.5 text-(--text) shadow-2xl outline-none"
    >
      <DropdownMenu.RadioGroup value={profiles.active.id} onValueChange={select} aria-label="Whose library">
        {#each profiles.profiles as profile (profile.id)}
          <DropdownMenu.RadioItem value={profile.id} textValue={profile.name} class={itemClass}>
            {#snippet children({ checked })}
              <ProfileAvatar {profile} class="size-8" />
              <span class="min-w-0 flex-1 truncate">{profile.name}</span>
              {#if checked}<Check class="size-4 shrink-0" aria-hidden="true" />{/if}
            {/snippet}
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
      <DropdownMenu.Separator class="mx-2 my-1.5 h-px bg-(--text)/8" />
      <DropdownMenu.Item class={itemClass} onSelect={() => (managing = true)}>
        <span class="grid size-8 shrink-0 place-items-center"><UserRoundCog class="size-4" aria-hidden="true" /></span>
        Manage profiles
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>
