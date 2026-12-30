import { previewSeries } from '$lib/backend/preview/series';
import type { ArchiveIndex, ScheduleResponse, ScheduleShow } from '$lib/catalog/types';

export const schedule: ScheduleResponse['schedule'] = {
  Monday: [
    { title: 'Grand Blue S3', page: 'grand-blue-s3', image_url: 'https://example.com/covers/158194.jpg', time: '17:30' },
    { title: 'World Is Dancing', page: 'world-is-dancing', image_url: 'https://example.com/covers/158709.jpg', time: '15:30' },
    { title: 'LIAR GAME', page: 'liar-game', image_url: 'https://example.com/covers/156078.jpg', time: '18:00' }
  ],
  Tuesday: [
    { title: 'Kimi ga Shinu made Koi wo Shitai', page: 'kimi-ga-shinu-made-koi-wo-shitai', image_url: 'https://example.com/covers/158712.jpg', time: '14:30' },
    { title: 'Sora wa Akai Kawa no Hotori', page: 'sora-wa-akai-kawa-no-hotori', image_url: 'https://example.com/covers/158138.jpg', time: '19:40' },
    { title: 'Yoroi Shin Den Samurai Troopers', page: 'yoroi-shin-den-samurai-troopers', image_url: 'https://example.com/covers/153952-1.jpg', time: '17:00' }
  ],
  Wednesday: [
    { title: 'Youjo Senki S2', page: 'youjo-senki-s2', image_url: 'https://example.com/covers/158371.jpg', time: '15:30' },
    { title: 'Clevatess S2', page: 'clevatess-s2', image_url: 'https://example.com/covers/157105.jpg', time: '14:00' },
    { title: 'Lv999 no Murabito', page: 'lv999-no-murabito', image_url: 'https://example.com/covers/158400.jpg', time: '18:00' }
  ],
  Thursday: [
    { title: 'Bungou Stray Dogs Wan! S2', page: 'bungou-stray-dogs-wan-s2', image_url: 'https://example.com/covers/157071.jpg', time: '14:40' },
    { title: 'BanG Dream! Yumemita', page: 'bang-dream-yumemita', image_url: 'https://example.com/covers/158693.jpg', time: '16:00' },
    { title: 'Reiwa no Dara-san', page: 'reiwa-no-dara-san', image_url: 'https://example.com/covers/155761.jpg', time: '14:30' }
  ],
  Friday: [
    { title: 'Tensei Shitara Slime Datta Ken S4', page: 'tensei-shitara-slime-datta-ken-s4', image_url: 'https://example.com/covers/156389.jpg', time: '17:00' },
    { title: 'Nige Jouzu no Wakagimi S2', page: 'nige-jouzu-no-wakagimi-s2', image_url: 'https://example.com/covers/156329.jpg', time: '18:00' },
    { title: 'Hell Mode S2', page: 'hell-mode-s2', image_url: 'https://example.com/covers/156314.jpg', time: '18:30' }
  ],
  Saturday: [
    { title: 'Black Torch', page: 'black-torch', image_url: 'https://example.com/covers/158363.jpg', time: '15:00' },
    { title: 'Yomi no Tsugai', page: 'yomi-no-tsugai', image_url: 'https://example.com/covers/156397.jpg', time: '18:00' },
    { title: 'Honzuki no Gekokujou S4', page: 'honzuki-no-gekokujou-s4', image_url: 'https://example.com/covers/155054.jpg', time: '11:30' }
  ],
  Sunday: [
    { title: 'Mushoku Tensei S3', page: 'mushoku-tensei-s3', image_url: 'https://example.com/covers/158340.jpg', time: '17:00' },
    { title: 'One Piece', page: 'one-piece', image_url: 'https://example.com/covers/73245.jpg', time: '18:00' },
    { title: 'Digimon Beatbreak', page: 'digimon-beatbreak', image_url: 'https://example.com/covers/151242.jpg', time: '05:00' }
  ]
};

const previewCovers = new Map([
  ['grand-blue-s3', 'bx199111-gBSuBG61ElcW.jpg'],
  ['world-is-dancing', 'bx206521-ecJuDgjth84C.png'],
  ['liar-game', 'bx197754-Q5KqcUhIdypp.png'],
  ['kimi-ga-shinu-made-koi-wo-shitai', 'bx187260-WW5RBa5NINRP.jpg'],
  ['sora-wa-akai-kawa-no-hotori', 'bx207809-cpS7CAyjN7iP.jpg'],
  ['yoroi-shin-den-samurai-troopers', 'bx194318-V3STmm4wutVQ.jpg'],
  ['youjo-senki-s2', 'bx135865-T7XIPMAbqcxN.png'],
  ['clevatess-s2', 'bx198946-IGXmbqBEYRYD.jpg'],
  ['lv999-no-murabito', 'bx197715-KLFLxU24U1uL.png'],
  ['bungou-stray-dogs-wan-s2', 'bx201667-oqaW97DQ7HUj.jpg'],
  ['bang-dream-yumemita', 'bx198376-sc5qcFv0RSH9.jpg'],
  ['reiwa-no-dara-san', 'bx203880-lnruKftb27Nr.png'],
  ['tensei-shitara-slime-datta-ken-s4', 'bx182205-q2AeO1owuQbO.jpg'],
  ['nige-jouzu-no-wakagimi-s2', 'bx182616-DymJCBpkR4qs.jpg'],
  ['hell-mode-s2', 'bx209983-sFOcKyqMufxb.jpg'],
  ['black-torch', 'bx187538-fXVXKYUA3VV6.jpg'],
  ['yomi-no-tsugai', 'bx195600-moI0UFArtOme.jpg'],
  ['honzuki-no-gekokujou-s4', 'bx171110-7zOdInS6DQNL.jpg'],
  ['mushoku-tensei-s3', 'bx178789-hNXjKFzUq7mk.jpg'],
  ['one-piece', 'bx21-ELSYx3yMPcKM.jpg'],
  ['digimon-beatbreak', 'bx188388-aXx9fsnvezBf.jpg']
]);

export function previewCover(slug: string): string | undefined {
  const file = previewCovers.get(slug);
  return file ? `https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/${file}` : undefined;
}

export const scheduleShows = Object.values(schedule).flat().filter(
  (show): show is ScheduleShow => Boolean(show)
);

export const mockIndex: ArchiveIndex = {
  shows: [
    ...scheduleShows.map(({ title, page }) => ({ title, page })),
    { title: 'Mushoku Tensei', page: 'mushoku-tensei' },
    { title: 'Mushoku Tensei S2', page: 'mushoku-tensei-s2' }
  ]
};

export function previewId(slug: string): number | undefined {
  const index = mockIndex.shows.findIndex((show) => show.page === slug);
  return index < 0 ? undefined : 900_000 + index;
}

export const series = previewSeries(previewId);

export function normalizeTitle(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export const recentFinale = 'sora-wa-akai-kawa-no-hotori';
const finaleDate = new Date(Date.now() - 2 * 86_400_000);
export const previewEndDate = {
  year: finaleDate.getFullYear(), month: finaleDate.getMonth() + 1, day: finaleDate.getDate()
};

export function catalogPreviewMode(): string | null {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('catalogPreview');
}
