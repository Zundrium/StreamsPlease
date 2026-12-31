import { expect } from '@playwright/test';
import { button, reveal, seconds, tab } from './controls.mjs';

async function startTrailer(page) {
  await reveal(page);
  await tab(page, 'Search').click();
  await page.getByLabel('Search anime', { exact: true }).fill('Frieren');
  await button(page, 'Search').click();
  await page.getByRole('button', { name: /^Open Frieren: Beyond Journey.s End$/ }).click({ timeout: 30_000 });
  await button(page, 'Watch trailer').click({ timeout: 30_000 });
  await button(page, 'Close trailer').waitFor();
}

async function checkResolution(page) {
  const pause = button(page, 'Pause trailer').last();
  await pause.waitFor({ timeout: 60_000 });
  const slider = page.getByRole('slider', { name: 'Trailer position', exact: true });
  const position = async () => {
    await reveal(page);
    return Number(await slider.getAttribute('aria-valuenow'));
  };
  await expect.poll(position, { timeout: 15_000 }).toBeGreaterThan(0);
  await reveal(page);
  await pause.click();
  const before = await position();
  await button(page, 'Forward 10 seconds').click();
  await expect.poll(position).toBeGreaterThan(before + 1);
}

async function checkRestored(page, previous, cancelSearch = false) {
  await reveal(page);
  const search = page.getByRole('region', { name: 'Trailer player' }).filter({ hasText: 'Searching YouTube' });
  await button(cancelSearch ? search : page, 'Close trailer').click({ timeout: 5000 });
  await button(page, 'Close trailer').waitFor({ state: 'detached' });
  await tab(page, 'Player').click();
  await button(page, 'Play playback').waitFor();
  await expect(button(page, 'Playback speed 1.25×')).toBeVisible();
  await expect.poll(async () => Math.abs(await seconds(page) - previous)).toBeLessThan(1);
  await button(page, 'Play playback').click();
  await expect.poll(() => seconds(page)).toBeGreaterThan(previous + 1);
  await button(page, 'Pause playback').click();
}

export async function checkTrailer(page) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const previous = await seconds(page);
    await startTrailer(page);
    await checkResolution(page);
    await checkRestored(page, previous);
  }
  const resumed = await seconds(page);
  await startTrailer(page);
  await checkRestored(page, resumed, true);
  console.log('Passed live trailer playback, replay, search cancellation and episode restoration');
}
