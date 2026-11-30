export interface RankableShow {
  anime: { id: number; averageScore?: number; popularity?: number };
}

export function topRanked<T extends RankableShow>(shows: readonly T[], limit = 10): T[] {
  return shows
    .filter(({ anime }) => anime.averageScore !== undefined || anime.popularity !== undefined)
    .sort(
      (left, right) =>
        (right.anime.averageScore ?? -1) - (left.anime.averageScore ?? -1) ||
        (right.anime.popularity ?? -1) - (left.anime.popularity ?? -1) ||
        left.anime.id - right.anime.id
    )
    .slice(0, limit);
}
