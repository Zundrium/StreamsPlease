import { mockIndex, previewId, series } from '$lib/backend/preview/catalog-fixtures';
import { previewIndexSeries } from '$lib/backend/preview/releases';
import type { MalRating } from '$lib/ratings/types';
import type { PreviewHandlers } from '$lib/backend/preview/types';

function append(parent: Element, name: string, value?: string | number) {
  const node = parent.ownerDocument.createElement(name);
  if (value !== undefined) node.textContent = String(value);
  parent.append(node);
  return node;
}

function appendRating(root: Element, row: MalRating) {
  const anime = append(root, 'anime');
  append(anime, 'series_animedb_id', row.malId);
  append(anime, 'series_title', row.title);
  append(anime, 'series_episodes', row.episodes);
  append(anime, 'my_watched_episodes', row.watched);
  append(anime, 'my_status', row.listStatus);
  append(anime, 'my_score', row.score);
  append(anime, 'my_start_date', '0000-00-00');
  append(anime, 'my_finish_date', '0000-00-00');
  append(anime, 'update_on_import', 0);
}

function ratingsDocument(ratings: MalRating[]) {
  const xml = document.implementation.createDocument(null, 'myanimelist');
  const info = append(xml.documentElement, 'myinfo');
  append(info, 'user_export_type', 1);
  append(info, 'user_total_anime', ratings.length);
  for (const row of ratings) appendRating(xml.documentElement, row);
  return xml;
}

function downloadRatings(ratings: MalRating[]): boolean {
  if (typeof document === 'undefined') return false;
  const xml = ratingsDocument(ratings);
  const file = new Blob([new XMLSerializer().serializeToString(xml)], { type: 'application/xml' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'streamsplease-ratings.xml';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}

export const ratingHandlers = {
  rating_mappings: ({ source, ids }) => {
    const known = [previewIndexSeries.id, ...series.keys(), ...mockIndex.shows.map((show) => previewId(show.page)!)];
    return [...new Set(known)].filter((id) => id && ids.includes(source === 'anilist' ? id : id + 100_000))
      .map((anilistId) => ({ anilistId, malId: anilistId + 100_000 }));
  },
  export_mal_ratings: ({ ratings }) => downloadRatings(ratings)
} satisfies Partial<PreviewHandlers>;
