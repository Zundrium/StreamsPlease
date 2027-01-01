import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_ARCHIVE, PREVIEW_INDEX } from '$lib/backend/preview/providers';
import { callPreviewBackend, SINTEL_MAGNET } from '$lib/backend/preview/handlers';
import { entryFromShow } from '$lib/library/metadata';
import { createCatalogClient } from '$lib/catalog/client';
import { catalogPage, createTorrentProviders } from '$lib/torrent/providers';
import { chooseVideoFile } from '$lib/torrent/media';
import { nextRelease } from '$lib/player/episodes/next-episode';
import { currentSeason } from '$lib/catalog/presentation';
import type { CatalogProviderResponse } from '$lib/catalog/providers';
import type { ShowDetails } from '$lib/catalog/types';

async function previewSeasonPack() {
  const client = createCatalogClient(callPreviewBackend, { cacheScope: 'preview' });
  const providers = createTorrentProviders(client, () => [PREVIEW_ARCHIVE, PREVIEW_INDEX]);
  const [media] = (await providers.loadSearch('Fool Night')).results;
  const page = catalogPage(media.id);
  const show = await providers.loadShow(page, 'UTC', media.id);
  const entry = entryFromShow(show, { title: show.title, page, time: '', image_url: '' });
  return { entry, media, show };
}

async function assertPackSelection(magnet: string, episode?: string) {
  const torrent = await callPreviewBackend('add_magnet', { magnet, episode });
  assert.ok(torrent);
  assert.equal(chooseVideoFile(torrent.details.files)?.fileId, 1);
  const id = torrent.id!;
  assert.equal((await callPreviewBackend('torrent_status', { id, fileId: 0 })).file_bytes, 0);
  assert.ok((await callPreviewBackend('torrent_status', { id, fileId: 1 })).file_bytes! > 0);
  await assert.rejects(callPreviewBackend('add_magnet', { magnet, episode: '13' }), /episode/);
}

test('preview episodes from a release index share one pack through search, library and next-episode selection', async () => {
  const { entry, media, show } = await previewSeasonPack();
  assert.equal(entry.anilistId, media.id);
  assert.equal(entry.availableEpisodes.length, 12);
  const next = nextRelease(show, '1');
  assert.equal(next?.episode, '02');
  assert.equal(next?.provider, 'example-index');
  const magnet = show.episode[1].downloads[0].magnet;
  assert.equal(magnet, next?.downloads[0].magnet);
  await assertPackSelection(magnet, next?.episode);
});

async function previewTitleDetails() {
  const current = currentSeason();
  const season = await callPreviewBackend('catalog_request', {
    provider: 'anilist', request: { kind: 'season', ...current }
  }) as CatalogProviderResponse;
  const search = await callPreviewBackend('catalog_request', {
    provider: 'anilist', request: { kind: 'search', query: 'Black Torch' }
  }) as CatalogProviderResponse;
  const details = await callPreviewBackend('provider_show', { page: 'black-torch', timezone: 'UTC' }) as ShowDetails;
  const other = await callPreviewBackend('provider_show', { page: 'liar-game', timezone: 'UTC' }) as ShowDetails;
  return { season, search, details, other };
}

test('preview identities are stable across search, seasons, and archive details', async () => {
  const { season, search, details, other } = await previewTitleDetails();
  assert.equal(search.items[0].id, season.items.find((show) => show.title.romaji === 'Black Torch')?.id);
  assert.equal(details.metadata_id, search.items[0].id);
  const cover = search.items[0].coverImage;
  assert.match(cover?.extraLarge ?? '', /^https:\/\/s4\.anilist\.co\/file\/anilistcdn\/media\/anime\/cover\/large\//);
  assert.equal(cover?.extraLarge, details.image_url);
  assert.equal(cover?.large, (await callPreviewBackend('provider_show', {
    page: 'black-torch', timezone: 'UTC', includeMetadata: false
  })).image_url);
  assert.notEqual(cover?.extraLarge, cover?.large);
  assert.notEqual(details.metadata_id, other.metadata_id);
  assert.ok(Object.values(details.episode).every((episode) => episode.downloads.every((download) => download.magnet === SINTEL_MAGNET)));
});

test('browser preview rejects commands it does not implement', async () => {
  await assert.rejects(
    callPreviewBackend('anilist_search' as 'runtime_info'),
    /does not implement anilist_search/
  );
});

function savedEntry() {
  const show = { title: 'Provider title', page: 'series', image_url: '', time: '' };
  const metadata: ShowDetails = {
    title: 'Canonical title', slug: 'series', synopsis: 'Metadata synopsis', image_url: 'cover.jpg',
    metadata_id: 1, episode_count: 12, episode: {}, batch: {}, genres: ['Adventure']
  };
  const entry = { ...entryFromShow(metadata, show), watchedEpisodes: ['01'] };
  return { show, entry };
}

test('provider-only episode refresh preserves saved metadata and watched progress', () => {
  const { show, entry } = savedEntry();
  const refreshed = entryFromShow({
    title: 'Provider title', slug: 'series', synopsis: 'Provider synopsis', image_url: '',
    episode: { '01': { episode: '01', show: 'Provider title', time: '', release_date: '', downloads: [] } }, batch: {}
  }, show, undefined, entry);
  assert.equal(refreshed.title, 'Canonical title');
  assert.equal(refreshed.synopsis, 'Metadata synopsis');
  assert.equal(refreshed.imageUrl, 'cover.jpg');
  assert.equal(refreshed.episodeCount, 12);
  assert.deepEqual(refreshed.watchedEpisodes, ['01']);
  assert.deepEqual(refreshed.availableEpisodes, ['01']);
});
