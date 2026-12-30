import type { AniListRelationNode, CatalogMedia, SeriesLinks } from '$lib/catalog/types';

const artwork = 'https://s4.anilist.co/file/anilistcdn/media/anime/';

function part(
  id: number, title: string, year: number, month: number, cover: string, banner: string,
  episodes: number, status = 'FINISHED', format = 'TV'
): CatalogMedia {
  return {
    id, idMal: id + 100_000, title: { romaji: title }, format, episodes, status,
    startDate: { year, month }, seasonYear: year,
    coverImage: { extraLarge: artwork + 'cover/large/' + cover, large: artwork + 'cover/medium/' + cover },
    bannerImage: banner ? artwork + 'banner/' + banner : undefined,
    genres: ['Action', 'Adventure', 'Supernatural']
  };
}

function chain(parts: CatalogMedia[]): CatalogMedia[] {
  const nodes: AniListRelationNode[] = parts.map(({ id, idMal, title, format, status, episodes, startDate, seasonYear, coverImage }) =>
    ({ id, idMal, title, format, status, episodes, startDate, seasonYear, coverImage, type: 'ANIME' }));
  return parts.map((media, index) => {
    const edges: SeriesLinks['edges'] = [];
    if (nodes[index - 1]) edges.push({ relationType: 'PREQUEL', node: nodes[index - 1] });
    if (nodes[index + 1]) edges.push({ relationType: 'SEQUEL', node: nodes[index + 1] });
    return { ...media, relations: { edges } };
  });
}

const jojo = "JoJo's Bizarre Adventure";
export const previewJoJo = chain([
  part(14719, `${jojo} (TV)`, 2012, 10, 'bx14719-VT5dRzTBSZ0w.jpg', '14719-m7Hv2AxcNNjM.jpg', 26),
  part(20474, `${jojo}: Stardust Crusaders`, 2014, 4, 'bx20474-xuqem5GBlBtb.jpg', '20474-peBLuUVAzNC3.jpg', 24),
  part(20799, `${jojo}: Stardust Crusaders - Battle in Egypt`, 2015, 1, 'bx20799-S1eyqBDlx51E.jpg', '20799-Fc9I1XG4TWtJ.jpg', 24),
  part(21450, `${jojo}: Diamond is Unbreakable`, 2016, 4, 'bx21450-D7XFwEQjZ5GA.jpg', '21450-5mgIkvOWnF9Z.jpg', 39),
  part(102883, `${jojo}: Golden Wind`, 2018, 10, 'bx102883-S9KzdMJhDswJ.png', '102883-8ffuBLnY5vNR.jpg', 39),
  part(131942, `${jojo}: Stone Ocean`, 2021, 12, 'bx131942-rermlZ9lplHX.png', '131942-qRGh8f8t2kMl.jpg', 12, 'FINISHED', 'ONA'),
  part(146722, `${jojo}: Stone Ocean Part 2`, 2022, 9, 'bx146722-hiZU7M33fBhn.jpg', '146722-nfTe0Exka4d5.jpg', 26, 'FINISHED', 'ONA'),
  part(190327, `Steel Ball Run ${jojo} 1st Stage`, 2026, 3, 'bx190327-riJNCFL7w9y4.jpg', '190327-bXr8tFZUdxOw.jpg', 1, 'FINISHED', 'ONA'),
  part(210482, `Steel Ball Run ${jojo} 2nd - 3rd Stage`, 2026, 9, 'bx210482-P1VNKbqdJ6Zj.jpg', '210482-pYAD0IbzNbgS.jpg', 11, 'FINISHED', 'ONA'),
  part(220622, `Steel Ball Run ${jojo} 4th - 6th Stage`, 2027, 6, 'bx220622-hndO4F9uiIRV.jpg', '', 12, 'NOT_YET_RELEASED', 'ONA')
]);

export function previewSeries(id: (slug: string) => number | undefined) {
  const titles = [...previewJoJo, ...chain([
    part(id('mushoku-tensei')!, 'Mushoku Tensei', 2021, 1, 'bx108465-1ANspF1EWyFx.jpg', '108465-RgsRpTMhP9Sv.jpg', 3),
    part(id('mushoku-tensei-s2')!, 'Mushoku Tensei S2', 2023, 7, 'bx146065-IjirxRK26O03.png', '146065-33RDijfuxLLk.jpg', 3),
    part(id('mushoku-tensei-s3')!, 'Mushoku Tensei S3', 2026, 7, 'bx178789-hNXjKFzUq7mk.jpg', '178789-9nHWmoRLlcLu.jpg', 12, 'RELEASING')
  ])];
  return new Map(titles.map((title) => [title.id, title]));
}
