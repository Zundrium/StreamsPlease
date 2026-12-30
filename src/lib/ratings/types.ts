export type ListStatus = 'Watching' | 'Completed' | 'On-Hold' | 'Dropped' | 'Plan to Watch';

export interface RatingMapping {
  anilistId: number;
  malId: number;
}

export interface MalRating {
  malId: number;
  title: string;
  score: number;
  episodes: number;
  watched: number;
  listStatus: ListStatus;
}
