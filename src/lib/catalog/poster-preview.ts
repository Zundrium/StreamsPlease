import { decodeEntities } from '$lib/catalog/presentation';
import type { AniListSeasonShow } from '$lib/catalog/types';

const sentences = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('en', { granularity: 'sentence' })
  : undefined;
const abbreviation = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|No|vs|e\.g|i\.e|[A-Z])\.\s*$/;

function plainText(value: string): string {
  return decodeEntities(value)
    .replace(/<\/?(?:br|p|div|li|hr)\b[^<>]*>/gi, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/~![\s\S]*?!~/g, '')
    .replace(/\[([^\[\]\n]+)\]\(https?:\/\/[^)\s]+\)/gi, '$1')
    .replace(/(?:\*{2}|_{2})/g, '')
    .replace(/(?:\(\s*Source:|\[\s*Written by MAL Rewrite\])[\s\S]*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstTwoSentences(description: string): string {
  if (!sentences) return description.split(/(?<=[.!?。！？])\s+/u, 2).join(' ');
  let count = 0;
  for (const { index, segment } of sentences.segment(description)) {
    if (abbreviation.test(segment)) continue;
    if (++count === 2) return description.slice(0, index + segment.length).trim();
  }
  return description;
}

export function posterPreview(anime: Pick<AniListSeasonShow, 'description' | 'genres'>) {
  const genres = [...new Set((anime.genres ?? []).map(plainText).filter(Boolean))];
  const summary = firstTwoSentences(plainText(anime.description ?? ''));
  return genres.length || summary ? { genres, summary } : undefined;
}
