import { catalogPreviewMode } from '$lib/backend/preview/catalog-fixtures';
import { livePopular, liveSearch, liveTitles } from '$lib/backend/preview/cinemeta';
import type { PreviewHandlers } from '$lib/backend/preview/types';
import type { CatalogMedia } from '$lib/catalog/types';

function requireOnline(): void {
  if (['offline', 'cinemeta-offline'].includes(catalogPreviewMode() ?? '')) {
    throw new Error('Cinemeta is unavailable in this preview.');
  }
}

export function previewTitles(query: string): Promise<CatalogMedia[]> {
  requireOnline();
  return liveSearch(query);
}

export const titleHandlers = {
  catalog_popular: ({ request }) => {
    requireOnline();
    return livePopular(request);
  },
  catalog_titles: ({ id, series }) => {
    requireOnline();
    return liveTitles(id, series);
  }
} satisfies Partial<PreviewHandlers>;
