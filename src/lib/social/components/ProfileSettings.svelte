<script lang="ts">
  import SettingsSection from '$lib/pages/settings/SettingsSection.svelte';
  import { Button } from '$lib/ui/button';
  import { Input } from '$lib/ui/input';
  import { Label } from '$lib/ui/label';
  import { Switch } from '$lib/ui/switch';
  import { getTogether } from '$lib/social/context';
  import { MAX_NAME_LENGTH, cleanDisplayName } from '$lib/room/protocol';

  const { social, room } = getTogether();
  let name = $derived(social.name);

  function save(event: SubmitEvent): void {
    event.preventDefault();
    if (!name.trim()) return;
    social.rename(name);
    name = social.name;
    social.notify(room.role === 'solo' ? 'Username saved.' : 'Username saved. Your room name updates next time you join.');
  }
</script>

<SettingsSection
  id="friends-profile" title="Friends &amp; profile"
  description="Your identity stays on this device. Changing your name keeps your friends."
>
  <div class="overflow-hidden rounded-3xl bg-(--bg-elevated) [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1">
    <form class="flex flex-col gap-2 p-5" onsubmit={save}>
      <Label for="social-name">Username</Label>
      <div class="flex items-center gap-2">
        <Input id="social-name" class="min-w-0 flex-1" bind:value={name} maxlength={MAX_NAME_LENGTH} autocomplete="off" />
        <Button type="submit" disabled={!name.trim() || cleanDisplayName(name) === social.name}>Save name</Button>
      </div>
      {#if social.profileError}<p class="text-xs text-chart-5" role="alert">{social.profileError}</p>{/if}
    </form>
    <label class="flex items-center justify-between gap-5 px-5 py-4">
      <span class="min-w-0">
        <strong class="block text-sm">Open a room automatically</strong>
        <small class="mt-1 block leading-relaxed text-(--text)/55">Your room opens when you open the player, or at startup once you have friends. Friends who join sync to your current episode, even when paused. People you connect with can see your IP address.</small>
      </span>
      <Switch checked={social.startOnline} aria-label="Open a room automatically" onCheckedChange={(enabled) => social.setStartOnline(enabled)} />
    </label>
    <label class="flex items-center justify-between gap-5 px-5 py-4">
      <span class="min-w-0">
        <strong class="block text-sm">Share what I’m watching</strong>
        <small class="mt-1 block leading-relaxed text-(--text)/55">Show the title and episode in your friends’ lists while you’re watching, before they join you.</small>
      </span>
      <Switch checked={social.shareActivity} aria-label="Share what I’m watching" onCheckedChange={(share) => social.setSharing(share)} />
    </label>
  </div>
</SettingsSection>
