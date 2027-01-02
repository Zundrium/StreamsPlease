import type { Page } from '@playwright/test';
import { button, view } from './preview';

const film = { id: 'tt1234567', name: 'Example Film', type: 'movie', releaseInfo: '2020', released: '2020-05-01' };

export async function openFilm(page: Page, scenario = '') {
  await page.route('https://v3-cinemeta.strem.io/**', route => {
    const metas = route.request().url().includes('/movie/') ? [film] : [];
    return route.fulfill({ json: { meta: film, metas } });
  });
  await page.goto('/?hdr=1' + scenario);
  await view(page, 'Search');
  await page.getByRole('radio', { name: 'Series & Movies' }).click();
  const search = page.getByLabel('Search series and movies', { exact: true });
  if (scenario.includes('&tv')) await search.press('Enter');
  await search.fill(film.name);
  await search.press('Enter');
  await button(page, 'Open Example Film').click();
}
