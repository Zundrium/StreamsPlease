import type { Page } from '@playwright/test';
import { button, expect, test, view } from './preview';

const film = { id: 'tt1234567', name: 'Example Film', type: 'movie', releaseInfo: '2020', released: '2020-05-01' };

async function openFilm(page: Page, scenario = '') {
  await page.route('https://v3-cinemeta.strem.io/**', route => {
    const metas = route.request().url().includes('/movie/') ? [film] : [];
    return route.fulfill({ json: { meta: film, metas } });
  });
  await page.goto('/?hdr=1' + scenario);
  await view(page, 'Search');
  await page.getByRole('radio', { name: 'Series & Movies' }).click();
  const search = page.getByLabel('Search series and movies', { exact: true });
  await search.fill(film.name);
  await search.press('Enter');
  await button(page, 'Open Example Film').click();
}

async function playFilm(page: Page) {
  await button(page, 'Play movie: Example Film').click();
  return page.getByRole('group', { name: 'Stream', exact: true });
}

test('a seeded HDR release wins over a more popular standard film', async ({ page }) => {
  await openFilm(page);
  await expect(page.getByText(/Example Films · 2160p · HDR/)).toBeVisible();
  await expect(await playFilm(page)).toContainText(/2160p.*HDR/);
});

test('a film with no HDR seeders opens at standard quality', async ({ page }) => {
  await openFilm(page, '&hdrPeers=0');
  await expect(page.getByText(/Example Films · 1080p/)).toBeVisible();
  const stream = await playFilm(page);
  await expect(stream).toContainText('1080p');
  await expect(stream).not.toContainText('HDR');
});

test('switching HDR off keeps a compatible device on the standard release', async ({ page }) => {
  await page.goto('/?hdr=1');
  await button(page, 'Account settings').click();
  const menu = button(page, 'Open settings menu');
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('tab', { name: 'Playback' }).click();
  await page.getByRole('switch', { name: 'Prefer HDR on this device' }).click();
  await openFilm(page);
  await expect(page.getByText(/Example Films · 1080p/)).toBeVisible();
  await expect(await playFilm(page)).toContainText('1080p');
});

test('an unreachable HDR film switches to the standard release by itself', async ({ page }) => {
  await openFilm(page, '&hdrPeers=offline');
  await expect(page.getByText(/Example Films · 2160p · HDR/)).toBeVisible();
  const stream = await playFilm(page);
  await expect(stream).toContainText('1080p');
  await expect(stream).not.toContainText('HDR');
});

test('the player offers a manual switch while HDR connects', async ({ page }) => {
  await openFilm(page);
  const stream = await playFilm(page);
  await button(page, 'Try next best standard').click();
  await expect(stream).toContainText('1080p');
  await expect(stream).not.toContainText('HDR');
});

test('a pending lookup always offers the next HDR copy and an independent standard fallback', async ({ page }) => {
  await openFilm(page, '&loading=metadata');
  await playFilm(page);
  const loader = page.getByRole('region', { name: 'Loading video' });
  await expect(loader).toContainText('Getting the file list');
  await expect(loader).toContainText(/File list request [2-9]/);
  await expect(loader.getByText('Example.Film.2020.2160p.HDR10', { exact: true })).toBeVisible();
  await expect(button(page, 'Try next best standard')).toBeInViewport({ ratio: 1 });
  await button(page, 'Try next best HDR').click();
  await expect(loader).toContainText('Example.Film.2020.2160p.HDR10.HEVC');
  await expect(button(page, 'Try next best HDR')).toHaveCount(0);
  await button(page, 'Try next best standard').click();
  await expect(loader).toContainText('Example.Film.2020.1080p');
  await expect(button(page, 'Try different release')).toBeEnabled();
});

test('a minute without peers stays recoverable and a pasted release can replace the last result', async ({ page }) => {
  await page.clock.install();
  await openFilm(page, '&hdrPeers=0&loading=waiting');
  await playFilm(page);
  const loader = page.getByRole('region', { name: 'Loading video' });
  await expect(loader).toContainText('Finding peers');
  await page.clock.fastForward(65_000);
  await expect(loader).toContainText('1:0');
  await button(page, 'Try different release').click();
  await expect(loader).toContainText('Example.Film.2020.1080p.WEB-DL');
  await button(page, 'Try different release').click();
  await tryLink(page);
  await expect(loader).toContainText('Alternative cut');
});

async function tryLink(page: Page) {
  const input = page.getByRole('textbox', { name: /Paste a link/ });
  await expect(input).toBeFocused();
  await input.fill('bad link');
  await button(page, 'Try link').click();
  await expect(page.getByRole('alert')).toContainText('magnet');
  await input.fill('magnet:?xt=urn:btih:' + '6'.repeat(40) + '&dn=Alternative%20cut');
  await button(page, 'Try link').click();
}
