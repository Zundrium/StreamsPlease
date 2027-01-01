<script lang="ts">
  import RevealImage from '$lib/ui/media/RevealImage.svelte';
  import SectionHeader from '$lib/ui/layout/SectionHeader.svelte';
  import SourceSetupNotice from '$lib/catalog/components/SourceSetupNotice.svelte';
  import CatalogNotice from '$lib/catalog/components/CatalogNotice.svelte';
  import SearchInput from '$lib/ui/input-group/SearchInput.svelte';
  import { CheckCircle2, Film } from '@lucide/svelte';
  import { Badge } from '$lib/ui/badge';
  import { Button } from '$lib/ui/button';
  import { placementButtons } from '$lib/catalog/components/placement';
  import { getTogether } from '$lib/social/context';
  import { Spinner } from '$lib/ui/spinner';
  import { Switch } from '$lib/ui/switch';
  import { preferredDownload } from '$lib/catalog/media';
  import { releaseLabels } from '$lib/catalog/presentation';
  import { getProviderConfig } from '$lib/torrent/provider-config.svelte';
  import { buildEpisodeSupplements, episodeNumberKey } from '$lib/catalog/episode-metadata';
  import { resumePosition } from '$lib/library/resume';
  import { formatPlaybackTime } from '$lib/player/playback-state';
  import type {
    ReleaseDownload,
    EpisodeRelease,
    ShowDetails
  } from '$lib/catalog/types';
  import type { LibraryEntry } from '$lib/library/types';
  import type { EpisodePlaybackRequest } from '$lib/player/types';
  import { localTimezone } from '$lib/shared/time';
  import type { CatalogDetailsActions } from '$lib/catalog/contracts';

  let {
    details, libraryEntry, premiere, airingLabel, preferredQuality, sourceSetup,
    mediaRevealReady, playingKey, episodeRequest, playRelease, onToggleWatched
  }: Pick<CatalogDetailsActions, 'preferredQuality' | 'sourceSetup' | 'onToggleWatched'> & {
    details: ShowDetails;
    libraryEntry?: LibraryEntry;
    premiere?: string;
    airingLabel: string;
    mediaRevealReady: boolean;
    playingKey: string;
    episodeRequest: (release: EpisodeRelease, download: ReleaseDownload) => EpisodePlaybackRequest;
    playRelease: (key: string, release: EpisodeRelease, download?: ReleaseDownload) => Promise<void>;
  } = $props();

  const timezone = localTimezone();
  const together = getTogether();
  const config = getProviderConfig();
  const calendarDayFormatter = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: timezone
  });
  const todayCalendarDay = calendarDayFormatter.format(new Date());
  const firstPageSize = 18;
  let episodeQuery = $state('');
  let episodeLimit = $state(firstPageSize);
  const movie = $derived(details.format === 'MOVIE');
  const releases = $derived(Object.values(details.episode ?? {}));
  const episodeSupplements = $derived(buildEpisodeSupplements(details));
  const episodes = $derived.by(() => {
    const term = movie ? '' : episodeQuery.trim().toLowerCase();
    const matches = term ? releases.filter(release => matchesEpisode(release, term)) : [...releases];
    return matches.sort(newestFirst);
  });

  function matchesEpisode(release: EpisodeRelease, term: string) {
    const supplement = episodeSupplements.get(episodeNumberKey(release.episode));
    return `${release.show} ${release.episode} ${supplement?.title ?? ''}`.toLowerCase().includes(term);
  }

  function newestFirst(left: EpisodeRelease, right: EpisodeRelease) {
    const leftEpisode = Number.parseFloat(left.episode);
    const rightEpisode = Number.parseFloat(right.episode);
    if (Number.isFinite(leftEpisode) && Number.isFinite(rightEpisode)) return rightEpisode - leftEpisode;
    return new Date(right.release_date).getTime() - new Date(left.release_date).getTime();
  }

  function releaseDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(date);
  }

  function qualityLabel(release: EpisodeRelease): string {
    return [...new Set(release.downloads.map((download) => download.res))]
      .sort((left, right) => Number(left) - Number(right))
      .map((quality) => quality ? `${quality}p` : 'Auto')
      .join(' · ');
  }

  function wasReleasedToday(value: string): boolean {
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && calendarDayFormatter.format(date) === todayCalendarDay;
  }

  function isWatched(episode: string): boolean {
    return libraryEntry?.watchedEpisodes.includes(episode) ?? false;
  }
</script>

<section class="mt-10" aria-labelledby="episodes-title">
  <SectionHeader id="episodes-title" title={movie ? 'Movie' : 'Episodes'} />
  {#if !releases.length && premiere}
    <CatalogNotice centered title={premiere === 'TBA' ? 'Premiere date to be announced' : `Premieres ${premiere}`}
      description="This title has not aired yet." />
  {:else if !releases.length && sourceSetup}
    <SourceSetupNotice centered setup={sourceSetup} />
  {:else if !releases.length}
    <CatalogNotice
      centered
      title={movie ? 'No playable movie found' : 'No playable episodes found'}
      description={movie ? 'Your sources have no release for this movie. Try again later.'
        : airingLabel || 'Your sources have no episodes for this title. Try again later.'}
    />
  {:else}
    {#if !movie}
      <div class="mt-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <p class="text-sm text-(--text)/60">
          {releases.length} available{details.episode_count ? ` of ${details.episode_count}` : ''}{airingLabel ? ` · ${airingLabel}` : ''}
        </p>
        <SearchInput
          class="w-full md:w-64"
          bind:value={episodeQuery}
          oninput={() => (episodeLimit = firstPageSize)}
          placeholder="Search episodes…"
          label="Search episodes"
        />
      </div>
    {/if}
    <div class="mt-8 overflow-hidden rounded-3xl bg-(--bg-elevated)">
      <table class="w-full border-collapse text-left">
        <thead class="bg-(--text)/[0.035] text-[10px] font-semibold uppercase tracking-[0.14em] text-(--text)/36">
          <tr>
            <th class="px-5 py-3.5">{movie ? 'Title' : 'Episode'}</th>
            <th class="hidden px-5 py-3.5 sm:table-cell">Release</th>
            <th class="px-5 py-3.5">Watched</th>
            <th class="px-5 py-3.5 text-right"><span class="sr-only">Action</span></th>
          </tr>
        </thead>
        <tbody>
          {#each episodes.slice(0, episodeLimit) as release (`${release.show}-${release.episode}`)}
            {@const { heading, subject } = releaseLabels(details.format, release.episode)}
            {@const preferred = preferredDownload(release, preferredQuality)}
            {@const releaseKey = `${release.show}-${release.episode}`}
            {@const watched = isWatched(release.episode)}
            {@const resumeAt = resumePosition(libraryEntry, release.episode)}
            {@const releasedToday = wasReleasedToday(release.release_date)}
            {@const supplement = movie ? undefined : episodeSupplements.get(episodeNumberKey(release.episode))}
            {@const image = supplement?.thumbnail ?? ''}
            {@const placement = preferred ? together.queue.placement(episodeRequest(release, preferred)) : 'play'}
            {@const action = placementButtons[placement]}
            {@const label = placement === 'play' && resumeAt ? 'Resume' : action.label}
            <tr class="border-t border-(--text)/7 transition-colors hover:bg-(--text)/[0.025]">
              <td class="px-5 py-4">
                <div class="flex min-w-0 items-center gap-4">
                  <div class="relative hidden aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-(--text)/6 sm:block lg:w-32">
                    <Film class="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-(--text)/18" />
                    {#if image}
                      <RevealImage class="absolute inset-0 size-full object-cover" src={image} alt="" loading="lazy" reveal={mediaRevealReady} />
                    {/if}
                  </div>
                  <div class="min-w-0">
                    <span class="flex flex-wrap items-center gap-2">
                      <strong class="block text-sm">{heading}</strong>
                      {#if releasedToday}<CheckCircle2 class="size-4 text-chart-1" aria-label="Released today" />{/if}
                    </span>
                    {#if supplement?.title}
                      <p class="mt-1 max-w-lg truncate text-sm text-(--text)/58" title={supplement.title}>{supplement.title}</p>
                    {/if}
                    <small class="mt-1 block text-[11px] text-(--text)/50" title={preferred?.releaseTitle}>
                      {config.label(release.provider)}{preferred?.batch ? ' · Season pack' : ''} · {qualityLabel(release)}{release.hdr ? ' · HDR' : ''}
                      {#if preferred?.seeders !== undefined} · {preferred.seeders} {preferred.seeders === 1 ? 'seed' : 'seeds'}{/if}
                      {supplement?.site ? ` · ${supplement.site} episode data` : ''}
                    </small>
                    {#if resumeAt}
                      <small class="mt-1 block text-[11px] font-medium text-(--text)/58">Stopped at {formatPlaybackTime(resumeAt)}</small>
                    {/if}
                    <small class="mt-1 block text-(--text)/38 sm:hidden">{releaseDate(release.release_date)}</small>
                  </div>
                </div>
              </td>
              <td class="hidden px-5 py-4 text-sm text-(--text)/48 sm:table-cell">{releaseDate(release.release_date)}</td>
              <td class="px-5 py-4">
                {#if libraryEntry}
                  <label class="inline-flex items-center gap-2.5 text-xs font-medium text-(--text)/55">
                    <Switch
                      checked={watched}
                      aria-label={`Mark ${subject} as ${watched ? 'unwatched' : 'watched'}`}
                      onCheckedChange={(checked) => {
                        if (checked !== watched && libraryEntry) onToggleWatched(libraryEntry.slug, release.episode);
                      }}
                    />
                    <span class="hidden md:inline">{watched ? 'Watched' : 'Unwatched'}</span>
                  </label>
                {:else}
                  <span class="text-xs text-(--text)/30">—</span>
                {/if}
              </td>
              <td class="px-5 py-4 text-right">
                <Button
                  variant="ghost"
                  size="sm"
                  class="gap-2"
                  disabled={!preferred || playingKey === releaseKey || placement === 'queued'}
                  title={label}
                  aria-label={`${label}: ${subject}${placement === 'play' && resumeAt ? ` at ${formatPlaybackTime(resumeAt)}` : ''}`}
                  onclick={() => void playRelease(releaseKey, release, preferred)}
                >
                  {#if playingKey === releaseKey}<Spinner class="size-3.5" />{:else}<action.icon class="size-3.5" fill={placement === 'play' ? 'currentColor' : 'none'} />{/if}
                  <span class="hidden sm:inline">{label}</span>
                </Button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if episodes.length === 0}<p class="py-16 text-center text-sm text-(--text)/45">No episodes found.</p>{/if}
    {#if episodes.length > episodeLimit}
      <Button variant="ghost" class="mt-6 w-full" onclick={() => (episodeLimit += 24)}>Show more <Badge class="ml-2">{episodes.length - episodeLimit}</Badge></Button>
    {/if}
  {/if}
</section>
