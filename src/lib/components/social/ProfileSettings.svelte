<script lang="ts">
  import { UserRound } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Label } from '$lib/components/ui/label';
  import { Switch } from '$lib/components/ui/switch';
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

<section class="mb-10 grid gap-8 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-chart-1 border-b border-(--text)/8 pb-10 md:grid-cols-[14rem_minmax(0,1fr)]" aria-labelledby="friends-profile">
  <div class="text-reveal">
    <span class="mb-3 grid size-9 place-items-center rounded-full bg-(--text)/6 text-(--text)/55"><UserRound class="size-4" /></span>
    <h2 id="friends-profile" class="font-semibold">Friends &amp; profile</h2>
    <p class="mt-2 text-sm leading-6 text-(--text)/50">Your identity stays on this device. Changing your name keeps your friends.</p>
  </div>
  <div class="overflow-hidden rounded-3xl border border-(--text)/8 bg-(--bg-elevated)">
    <form class="flex flex-col gap-2 p-5" onsubmit={save}>
      <Label for="social-name">Username</Label>
      <div class="flex items-center gap-2">
        <Input id="social-name" class="min-w-0 flex-1" bind:value={name} maxlength={MAX_NAME_LENGTH} autocomplete="off" />
        <Button type="submit" disabled={!name.trim() || cleanDisplayName(name) === social.name}>Save name</Button>
      </div>
      {#if social.profileError}<p class="text-xs text-chart-5" role="alert">{social.profileError}</p>{/if}
    </form>
    <label class="flex items-center justify-between gap-5 border-t border-(--text)/8 px-5 py-4">
      <span class="min-w-0">
        <strong class="block text-sm">Go online at startup</strong>
        <small class="mt-1 block leading-relaxed text-(--text)/55">If you have friends, open a room automatically. Friends who join sync to your current episode, even when paused. People you connect with can see your IP address.</small>
      </span>
      <Switch checked={social.startOnline} aria-label="Go online at startup" onCheckedChange={(enabled) => social.setStartOnline(enabled)} />
    </label>
    <label class="flex items-center justify-between gap-5 border-t border-(--text)/8 px-5 py-4">
      <span class="min-w-0">
        <strong class="block text-sm">Share what I’m watching</strong>
        <small class="mt-1 block leading-relaxed text-(--text)/55">Show the title and episode in your friends’ lists while you’re watching, before they join you.</small>
      </span>
      <Switch checked={social.shareActivity} aria-label="Share what I’m watching" onCheckedChange={(share) => social.setSharing(share)} />
    </label>
  </div>
</section>
