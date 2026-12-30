import { SEASON_ORDER, type AnimeSeason } from '$lib/catalog/types';

export function validCatalogId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 2_147_483_647;
}

export function validProviderId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,32}$/.test(value);
}

export function validSeason(value: unknown): value is AnimeSeason {
  return SEASON_ORDER.some((season) => season === value);
}
