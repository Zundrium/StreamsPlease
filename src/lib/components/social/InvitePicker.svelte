<script lang="ts">
  import { onMount } from 'svelte';
  import { Check, Film, Send, UserRoundPlus, Users } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Label } from '$lib/components/ui/label';
  import { Select, SelectContent, SelectItem, SelectTrigger } from '$lib/components/ui/select';
  import { Spinner } from '$lib/components/ui/spinner';
  import RevealImage from '$lib/components/shared/RevealImage.svelte';
  import FriendAvatar from '$lib/components/social/FriendAvatar.svelte';
  import { posterUrl } from '$lib/catalog';
  import { errorMessage } from '$lib/errors';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import { MAX_PARTICIPANTS } from '$lib/room/protocol';
  import { getTogether } from '$lib/social/context';
  import { friendId } from '$lib/social/codes';
  import {
    invitationEpisode, playableEpisodes, sameGroup, sameSeries,
    sharedPosition, suggestedEpisode, type Series
  } from '$lib/social/watching';
  import { localTimezone } from '$lib/time';
  import type { SubsPleaseShowResponse } from '$lib/types';

  let { series }: { series: Series } = $props();
  const together = getTogether();
  const { social, room } = together;
  let members = $state<string[]>([]);
  let choice = $state('');
  let details = $state.raw<SubsPleaseShowResponse | null>(null);
  let error = $state('');
  let retry = $state(0);
  let groups = $derived(together.groups(series));
  let mark = $derived(groups.find((group) => sameGroup(group.members, members)));
  let episodes = $derived(details ? playableEpisodes(details) : []);
  let episode = $derived(choice || suggestedEpisode(episodes, mark));
  let position = $derived(sharedPosition(mark, episode));
  let people = $derived(social.friends.filter((friend) => members.includes(friendId(friend.code))));
  let recipients = $derived(people.filter((friend) => !together.members.includes(friendId(friend.code))));
  let current = $derived(room.roomState?.media);
  let sameRoom = $derived(current && sameSeries(current, series));
  let problem = $derived(
    room.role === 'guest' ? 'Only the host can send invitations. You can still save a badge.'
      : room.locked ? 'Unlock your room to invite friends.'
      : together.waiting ? 'You already have an episode invitation pending.'
      : recipients.length + Math.max(room.roster.length, 1) > MAX_PARTICIPANTS ? 'There isn’t enough room for everyone you selected.'
      : current && !sameRoom ? 'Stop the current room episode before inviting someone to another series.'
      : ''
  );
  let disabled = $derived(!recipients.length
    || together.opening || room.role === 'connecting' || social.connecting
    || Boolean(problem) || (!sameRoom && (!episode || !details))
    || recipients.some((friend) => Boolean(social.pending[friendId(friend.code)])));

  onMount(() => {
    members = [...(groups[0]?.members ?? [])];
  });

  $effect(() => {
    retry;
    const target = series;
    let cancelled = false;
    error = '';
    details = null;
    if (!social.friends.length || sameRoom || room.role === 'guest') return;
    together.loadShow(target.slug, localTimezone(), target.anilistId).then((value) => {
      if (cancelled) return;
      if (target.anilistId && value.metadata_id && value.metadata_id !== target.anilistId) throw new Error('The provider returned a different series.');
      details = value;
      if (!playableEpisodes(value).length) error = value.providerWarnings?.[0] ?? 'No playable episodes are available yet.';
    }).catch((reason) => {
      if (!cancelled) error = errorMessage(reason);
    });
    return () => { cancelled = true; };
  });

  function select(id: string) {
    choice = '';
    members = members.includes(id) ? members.filter((member) => member !== id) : [...members, id];
  }

  function invite() {
    if (disabled) return;
    if (sameRoom) {
      void together.sendInvites(recipients);
      return;
    }
    if (!details) return;
    try {
      const request = invitationEpisode(series, details, episode, together.quality());
      void together.sendInvites(recipients, { episode: request, details });
    } catch (reason) {
      together.social.notify(errorMessage(reason), true);
    }
  }

  function toggleMark() {
    if (mark) together.unmark(series, members);
    else together.mark(series, members, details ?? undefined);
    together.close();
  }
</script>

<div class="flex items-center gap-4">
  <span class="relative grid h-20 w-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-(--text)/6">
    {#if series.imageUrl}<RevealImage class="peer size-full object-cover" src={posterUrl(series.imageUrl)} alt="" />{/if}
    <Film class="absolute size-5 text-(--text)/45 peer-data-[image-state=ready]:hidden" />
  </span>
  <div class="min-w-0 flex-1">
    <h3 class="mb-1.5 line-clamp-2 text-base font-semibold leading-5">{series.title}</h3>
    {#if current && sameRoom}
      <p class="text-xs text-(--text)/60">Playing in your room · Episode {current.episode}</p>
    {:else if !social.friends.length || room.role === 'guest'}
      <p class="text-xs text-(--text)/60">Watch together</p>
    {:else if error}
      <div class="flex items-center gap-2 text-xs">
        <p role="alert" class="text-chart-5">{error}</p>
        <Button size="sm" variant="ghost" onclick={() => (retry += 1)}>Retry</Button>
      </div>
    {:else if !details}
      <span class="flex items-center gap-2 text-xs text-(--text)/60" role="status"><Spinner class="size-4" />Finding episodes…</span>
    {:else}
      <Select type="single" value={episode} onValueChange={(value) => { if (value) choice = value; }}>
        <SelectTrigger aria-label="Episode to watch together" class="h-9 w-full text-sm">
          Episode {episode}{position > 0 ? ' · Resume at ' + formatPlaybackTime(position) : ''}
        </SelectTrigger>
        <SelectContent>
          {#each episodes as item (item)}
            <SelectItem value={item} label={'Episode ' + item}>Episode {item}</SelectItem>
          {/each}
        </SelectContent>
      </Select>
    {/if}
  </div>
</div>

{#if groups.length > 1}
  <div class="flex flex-wrap gap-1.5" aria-label="Saved groups">
    {#each groups as group (group.members.join())}
      <Button size="sm" class="max-w-full gap-1.5" variant={mark === group ? 'default' : 'ghost'} onclick={() => { members = [...group.members]; choice = ''; }}>
        <Users class="size-3.5" /><span class="truncate">{together.names(group.members)}</span>
      </Button>
    {/each}
  </div>
{/if}

{#if social.friends.length}
  <div class="flex items-center justify-between">
    <Label>Choose friends</Label>
    <span class="text-xs text-(--text)/50">{members.length} selected</span>
  </div>
  <div class="flex max-h-56 flex-col gap-1 overflow-y-auto" role="group" aria-label="Choose friends">
    {#each social.friends as friend (friend.code)}
      {@const id = friendId(friend.code)}
      {@const selected = members.includes(id)}
      {@const present = together.members.includes(id)}
      {@const status = social.presence[id]}
      <button
        type="button"
        aria-pressed={selected}
        disabled={!selected && members.length >= MAX_PARTICIPANTS - 1}
        class="flex items-center gap-3 rounded-2xl p-2.5 text-left text-sm transition hover:bg-(--text)/6 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-chart-1 disabled:opacity-50 {selected ? 'bg-chart-1/10' : ''}"
        onclick={() => select(id)}
      >
        <FriendAvatar {friend} online={status === undefined ? undefined : Boolean(status)} />
        <span class="min-w-0 flex-1 truncate text-sm font-medium">{friend.name}</span>
        <small class="max-w-40 truncate text-xs text-(--text)/55">
          {present ? 'In your room' : status?.watching ? 'Watching ' + status.watching.title : status ? 'Available' : status === null ? 'Unavailable' : ''}
        </small>
        <span class="grid size-5 place-items-center rounded-full border {selected ? 'border-chart-1 bg-chart-1 text-white' : 'border-(--text)/25'}">
          {#if selected}<Check class="size-3.5" />{/if}
        </span>
      </button>
    {/each}
  </div>
  <p class="text-xs leading-relaxed text-(--text)/58">
    {problem || (sameRoom ? 'Friends who accept will join your current episode.' : 'Playback starts when a friend joins. Your Library will show who you’re watching with. You can also save a badge without inviting anyone.')}
  </p>
  <div class="grid grid-cols-2 gap-2">
    <Button variant="ghost" disabled={!people.length || together.opening} onclick={toggleMark}>{mark ? 'Remove badge' : 'Save badge'}</Button>
    <Button class="gap-2" {disabled} onclick={invite}>
      {#if together.opening}<Spinner class="size-4" />{:else}<Send class="size-4" />{/if}
      {recipients.length > 1 ? 'Send invites' : 'Send invite'}
    </Button>
  </div>
{:else}
  <p class="py-2 text-sm text-(--text)/65">Add a friend to watch this series together and save your place.</p>
  <Button class="gap-2" onclick={() => (together.panel = 'friends')}><UserRoundPlus class="size-4" />Add friend</Button>
{/if}
