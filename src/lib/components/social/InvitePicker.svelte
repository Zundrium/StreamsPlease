<script lang="ts">
  import { onMount } from 'svelte';
  import { Check, Film, Link, Play, UserRoundPlus, Users } from '@lucide/svelte';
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
  let linked = $state(false);
  let error = $state('');
  let retry = $state(0);
  let groups = $derived(together.groups(series));
  let mark = $derived(groups.find((group) => sameGroup(group.members, members)));
  let episodes = $derived(details ? playableEpisodes(details) : []);
  let episode = $derived(choice || suggestedEpisode(episodes, mark));
  let people = $derived(social.friends.filter((friend) => members.includes(friendId(friend.code))));
  let recipients = $derived(people.filter((friend) => !together.members.includes(friendId(friend.code))));
  let position = $derived(sharedPosition(
    recipients.length ? mark : groups.find((group) => sameGroup(group.members, together.members)), episode
  ));
  let current = $derived(room.roomState?.media);
  let sameRoom = $derived(current && sameSeries(current, series));
  let problem = $derived(
    room.role === 'guest' ? 'Only the host can start watching together.'
      : room.locked && recipients.length ? 'Unlock your room to invite friends.'
      : together.waiting ? 'You already have an episode invitation pending.'
      : recipients.length + Math.max(room.roster.length, 1) > MAX_PARTICIPANTS ? 'There isn’t enough room for everyone you selected.'
      : current && !sameRoom ? 'Stop the current room episode before inviting someone to another series.'
      : sameRoom && !recipients.length ? 'You’re already watching this together.'
      : ''
  );
  let disabled = $derived(!people.length
    || together.opening || room.role === 'connecting' || social.connecting
    || Boolean(problem) || (!sameRoom && (!episode || !details))
    || recipients.some((friend) => Boolean(social.pending[friendId(friend.code)])));

  onMount(() => {
    members = [...(groups[0]?.members ?? [])];
    linked = groups.length === 1;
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
      if (recipients.length) void together.sendInvites(recipients, { episode: request, details });
      else together.startTogether({ episode: request, details });
    } catch (reason) {
      together.social.notify(errorMessage(reason), true);
    }
  }

  function link() {
    together.mark(series, members, details ?? undefined);
    linked = true;
  }

  function unlink() {
    together.unmark(series, members);
    together.close();
  }
</script>

{#snippet poster(frame: string, icon: string)}
  <span class="poster-art grid place-items-center bg-(--text)/6 {frame}">
    {#if series.imageUrl}<RevealImage class="peer" src={posterUrl(series.imageUrl)} alt="" />{/if}
    <Film class="absolute text-(--text)/45 peer-data-[image-state=ready]:hidden {icon}" />
  </span>
{/snippet}

{#if linked}
  <div class="flex flex-col items-center gap-3 py-2 text-center">
    <span class="relative">
      {@render poster('w-24 rounded-2xl', 'size-6')}
      <span class="absolute -right-3 -bottom-3 grid size-9 place-items-center rounded-full bg-chart-2 text-white shadow-lg"><Check class="size-5" strokeWidth={3} /></span>
    </span>
    <div class="mt-2" role="status">
      <h3 class="text-lg font-semibold">You’re linked up with {together.names(members)}</h3>
      <p class="mt-1 text-sm text-(--text)/65">{series.title} is saved in your Library.</p>
    </div>
    {#if problem}
      <p class="text-sm text-(--text)/65">{problem}</p>
    {:else if current && sameRoom}
      <p class="text-sm text-(--text)/65">Playing in your room · Episode {current.episode}</p>
    {:else if error}
      <div class="flex items-center gap-2 text-sm">
        <p role="alert" class="text-chart-5">{error}</p>
        <Button size="sm" variant="ghost" onclick={() => (retry += 1)}>Retry</Button>
      </div>
    {:else if !details}
      <span class="flex items-center gap-2 text-sm text-(--text)/65" role="status"><Spinner class="size-4" />Finding episodes…</span>
    {:else if episodes.length}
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
  <div class="grid grid-cols-2 gap-2">
    <Button variant="ghost" onclick={together.close}>Cancel</Button>
    <Button class="gap-2 max-sm:px-2" {disabled} onclick={invite}>
      {#if together.opening}<Spinner class="size-4" />{:else}<Play class="size-4" fill="currentColor" />{/if}
      Watch together now
    </Button>
  </div>
  <button type="button" class="mx-auto text-xs text-(--text)/60 underline underline-offset-2 hover:text-(--text)" onclick={() => (linked = false)}>Change friends</button>
{:else}
  <div class="flex items-center gap-4">
    {@render poster('w-14 shrink-0 rounded-xl', 'size-5')}
    <h3 class="line-clamp-2 min-w-0 flex-1 text-base font-semibold leading-5">{series.title}</h3>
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
          <span class="grid size-5 place-items-center rounded-full {selected ? 'bg-chart-1 text-white' : 'bg-(--text)/12'}">
            {#if selected}<Check class="size-3.5" />{/if}
          </span>
        </button>
      {/each}
    </div>
    <div class="flex gap-2">
      {#if mark}<Button variant="ghost" onclick={unlink}>Remove link</Button>{/if}
      <Button class="flex-1 gap-2" disabled={!people.length} onclick={link}><Link class="size-4" />{mark ? 'Continue' : 'Link up'}</Button>
    </div>
  {:else}
    <p class="py-2 text-sm text-(--text)/65">Add a friend to watch this series together and save your place.</p>
    <Button class="gap-2" onclick={() => (together.panel = 'friends')}><UserRoundPlus class="size-4" />Add friend</Button>
  {/if}
{/if}
