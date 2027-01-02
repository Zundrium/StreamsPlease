<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Pencil, Trash2 } from '@lucide/svelte';
  import { MAIN_PROFILE, MAX_PROFILES, type LibraryProfile, type ProfileChoices } from '$lib/library/profile-types';
  import { profileNameProblem } from '$lib/pages/settings/profile-name';
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import { errorMessage } from '$lib/shared/errors';
  import ProfileAvatar from '$lib/social/components/ProfileAvatar.svelte';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import { Switch } from '$lib/ui/switch';

  type Mode = 'rename' | 'remove';
  type Field = 'use' | 'new' | 'edit';

  let { profiles, active, focus }: { profiles: ProfileChoices; active: boolean; focus: boolean } = $props();

  let root: HTMLElement;
  let editing = $state<{ id: string; mode: Mode } | null>(null);
  let name = $state('');
  let newName = $state('');
  let failure = $state<{ field: Field; message: string } | null>(null);
  let status = $state('');
  const full = $derived(profiles.profiles.length >= MAX_PROFILES);

  onMount(() => {
    if (focus) focusOn(`rename-${profiles.active.id}`);
  });

  function focusOn(target: string): void {
    root.querySelector<HTMLElement>(`[data-focus="${target}"]`)?.focus();
  }

  async function edit(profile: LibraryProfile, mode: Mode): Promise<void> {
    editing = { id: profile.id, mode };
    name = profile.name;
    failure = null;
    await tick();
    focusOn(mode === 'rename' ? 'name' : 'cancel');
  }

  async function finish(target: string): Promise<void> {
    editing = null;
    failure = null;
    await tick();
    focusOn(target);
  }

  function checkName(value: string, id?: string): void {
    const problem = profileNameProblem(value, profiles.profiles, id);
    if (problem) throw new Error(problem);
  }

  function attempt(field: Field, action: () => void): boolean {
    failure = null;
    status = '';
    try {
      action();
      return true;
    } catch (reason) {
      failure = { field, message: errorMessage(reason) };
      return false;
    }
  }

  function add(event: SubmitEvent): void {
    event.preventDefault();
    const added = attempt('new', () => {
      checkName(newName);
      status = `${profiles.create(newName).name} added.`;
    });
    if (!added) return focusOn('new');
    newName = '';
  }

  function rename(event: SubmitEvent, { id }: LibraryProfile): void {
    event.preventDefault();
    const renamed = attempt('edit', () => {
      checkName(name, id);
      profiles.rename(id, name);
    });
    if (!renamed) return focusOn('name');
    status = 'Profile renamed.';
    void finish(`rename-${id}`);
  }

  function remove(profile: LibraryProfile): void {
    if (!attempt('edit', () => profiles.remove(profile.id))) return;
    status = `${profile.name} removed.`;
    void finish(`rename-${MAIN_PROFILE}`);
  }
</script>

{#snippet problem(field: Field)}
  {#if failure?.field === field}
    <p id="profile-{field}-error" class="text-sm leading-6 text-red-600 wrap-anywhere dark:text-red-400" role="alert">{failure.message}</p>
  {/if}
{/snippet}

{#snippet renaming(profile: LibraryProfile)}
  <form class="grid gap-2" novalidate onsubmit={(event) => rename(event, profile)}>
    <div class="flex flex-wrap items-center gap-2">
      <Input
        data-focus="name" class="min-w-40 flex-1" aria-label={`New name for ${profile.name}`} autocomplete="off" enterkeyhint="done"
        bind:value={name} aria-invalid={failure?.field === 'edit'} aria-describedby={failure?.field === 'edit' ? 'profile-edit-error' : undefined}
      />
      <div class="flex gap-2">
        <Button type="submit">Save</Button>
        <Button variant="ghost" data-mobile-back={active || undefined} onclick={() => void finish(`rename-${profile.id}`)}>Cancel</Button>
      </div>
    </div>
    {@render problem('edit')}
  </form>
{/snippet}

{#snippet confirmation(profile: LibraryProfile)}
  <div class="grid gap-2 rounded-2xl bg-(--text)/5 p-4 text-sm" role="group" aria-label={`Confirm removing ${profile.name}`}>
    <p class="wrap-anywhere">Remove {profile.name}?</p>
    <p class="text-xs leading-5 text-(--text)/70 wrap-anywhere">This deletes {profile.name}’s library on this device and all linked devices. You cannot undo this.</p>
    {@render problem('edit')}
    <div class="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="ghost" data-focus="cancel" data-mobile-back={active || undefined} onclick={() => void finish(`remove-${profile.id}`)}>Cancel</Button>
      <Button size="sm" variant="destructive" onclick={() => remove(profile)}>Remove and delete library</Button>
    </div>
  </div>
{/snippet}

{#snippet row(profile: LibraryProfile)}
  {@const mode = editing?.id === profile.id ? editing.mode : undefined}
  <li class="grid gap-3 border-t border-(--text)/8 px-5 py-3">
    <div class="flex items-center gap-3">
      <ProfileAvatar {profile} />
      <span class="min-w-0 flex-1">
        <strong class="block truncate text-sm" title={profile.name}>{profile.name}</strong>
        {#if profile.id === profiles.active.id}<small class="block text-(--text)/60">In use on this device</small>{/if}
      </span>
      {#if !mode}
        <Button variant="ghost" size="icon" data-focus="rename-{profile.id}" aria-label={`Rename ${profile.name}`} title={`Rename ${profile.name}`}
          onclick={() => void edit(profile, 'rename')}><Pencil class="size-4" /></Button>
        {#if profile.id !== MAIN_PROFILE}
          <Button variant="ghost" size="icon" data-focus="remove-{profile.id}" aria-label={`Remove ${profile.name}`} title={`Remove ${profile.name}`}
            onclick={() => void edit(profile, 'remove')}><Trash2 class="size-4" /></Button>
        {/if}
      {/if}
    </div>
    {#if mode === 'rename'}{@render renaming(profile)}{:else if mode === 'remove'}{@render confirmation(profile)}{/if}
  </li>
{/snippet}

{#snippet adding()}
  <form class="grid gap-2 border-t border-(--text)/8 p-5" novalidate onsubmit={add}>
    <Label for="new-profile">New profile</Label>
    <div class="flex items-center gap-2">
      <Input
        id="new-profile" data-focus="new" class="min-w-0 flex-1" placeholder="Name" autocomplete="off" enterkeyhint="done"
        bind:value={newName} aria-invalid={failure?.field === 'new'} aria-describedby={failure?.field === 'new' ? 'profile-new-error' : undefined}
      />
      <Button type="submit">Add profile</Button>
    </div>
    {@render problem('new')}
  </form>
{/snippet}

<SettingsSection
  id="library-profiles-title" title="Profiles"
  description="Give everyone who uses this app their own library."
>
  <div bind:this={root} class="overflow-hidden rounded-3xl bg-(--bg-elevated)">
    <div class="flex items-center justify-between gap-5 px-5 py-4">
      <div class="min-w-0">
        <label for="use-profiles" class="text-sm font-semibold">Use profiles</label>
        <p id="profiles-help" class="mt-1 text-xs leading-5 text-(--text)/60">
          Profiles are per person and sync to your linked devices. Each device remembers its own choice. Only the library is separate. Ratings, friends and settings are shared. Friends see the name of the active profile.
          {#if profiles.enabled}Turning profiles off opens {profiles.profiles[0].name}’s library and keeps the others.{/if}
        </p>
        {@render problem('use')}
      </div>
      <Switch id="use-profiles" aria-describedby="profiles-help" bind:checked={() => profiles.enabled, enabled => void attempt('use', () => profiles.setEnabled(enabled))} />
    </div>
    {#if profiles.enabled}
      <ul aria-label="Profiles">
        {#each profiles.profiles as profile (profile.id)}{@render row(profile)}{/each}
      </ul>
      {#if full}
        <p class="border-t border-(--text)/8 px-5 py-4 text-sm text-(--text)/70" role="status">You have reached the maximum of {MAX_PROFILES} profiles. Remove one to add another.</p>
      {:else}
        {@render adding()}
      {/if}
    {/if}
    <p class="sr-only" role="status">{status}</p>
  </div>
</SettingsSection>
