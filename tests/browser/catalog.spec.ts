import type { Page } from '@playwright/test';
import { button, expect, search, test, view } from './preview';

test('return from details to the same search and clear its results', async ({ page }) => {
  await search(page, 'Grand Blue');
  await button(page, 'Back').click();
  const input = page.getByLabel('Search anime', { exact: true });
  await expect(input).toHaveValue('Grand Blue');
  await expect(button(page, 'Open Grand Blue S3')).toBeVisible();
  await button(page, 'Clear search').click();
  await expect(input).toHaveValue('');
  await expect(button(page, 'Search')).toBeDisabled();
  await expect(button(page, 'Open Grand Blue S3')).toHaveCount(0);
});

test('filter and clear episodes and mark one watched', async ({ page }) => {
  await search(page, 'Grand Blue');
  await button(page, 'Add to library').click();
  const input = page.getByLabel('Search episodes', { exact: true });
  await input.fill('unknown-episode');
  await expect(page.getByText('No episodes found.')).toBeVisible();
  await button(page, 'Clear search').click();
  await expect(input).toHaveValue('');
  await page.getByRole('switch', { name: 'Mark episode 01 as watched' }).click();
  await expect(page.getByRole('switch', { name: 'Mark episode 01 as unwatched' })).toBeVisible();
});

test('library search and back navigation preserve the saved show', async ({ page }) => {
  await search(page, 'Grand Blue');
  await button(page, 'Add to library').click();
  await view(page, 'Library');
  const input = page.getByLabel('Search library and backlog shows');
  await input.fill('unknown-series');
  await expect(page.getByText('No shows found')).toBeVisible();
  await button(page, 'Clear library search').click();
  await expect(input).toHaveValue('');
  await button(page, 'Open Grand Blue S3').click();
  await expect(button(page, 'Remove from library')).toBeVisible();
  await button(page, 'Back').click();
  await expect(button(page, 'Open Grand Blue S3')).toBeVisible();
});

test('catalog outage keeps the archive searchable and the library accessible', async ({ page }) => {
  await page.goto('/?catalogPreview=offline');
  await view(page, 'Search');
  const input = page.getByLabel('Search anime', { exact: true });
  await input.fill('Grand Blue');
  await input.press('Enter');
  await expect(page.getByText('Catalog search unavailable')).toBeVisible();
  await expect(button(page, 'Open Grand Blue S3')).toBeVisible();
  await view(page, 'Library');
  await expect(button(page, 'Start discovering')).toBeVisible();
});

test('Discovery reactions advance the selection and enable recommendations', async ({ page }) => {
  await view(page, 'Discovery');
  await view(page, 'Recommendations');
  await expect(page.getByText('Love a show to get recommendations')).toBeVisible();
  await view(page, 'Airing');
  const title = page.locator('h2[id]').first();
  const first = await title.innerText();
  await page.getByRole('button', { name: /Love it/ }).click();
  await expect(title).not.toHaveText(first);
  const next = await title.innerText();
  await page.getByRole('button', { name: /Not for me/ }).click();
  await expect(title).not.toHaveText(next);
  await view(page, 'Recommendations');
  await expect(page.getByRole('button', { name: /Love it/ })).toBeVisible();
});

test('season search clears without leaving the selected tab', async ({ page }) => {
  await view(page, 'AniList');
  const input = page.getByLabel('Search this season');
  await input.fill('unknown-series');
  await button(page, 'Clear search').click();
  await expect(input).toHaveValue('');
  await expect(page.getByRole('tab', { name: 'AniList' })).toHaveAttribute('aria-selected', 'true');
});

for (const tab of ['AniList', 'Discovery']) {
  test(`${tab} keeps its catalog usable while the schedule is offline and supports retry`, async ({ page }) => {
    await page.goto('/?catalogPreview=schedule-offline');
    await view(page, tab);
    const retry = button(page, 'Retry schedule');
    await expect(retry).toBeVisible();
    if (tab === 'AniList') await expect(button(page, 'Open Grand Blue S3')).toBeVisible();
    else await expect(page.getByRole('button', { name: /Love it/ })).toBeVisible();
    await page.evaluate(() => history.replaceState(history.state, '', '/'));
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(page.getByText('The preview schedule is unavailable.')).toHaveCount(0);
  });
}

const libraryKey = 'streamsplease.library.v2';

async function loadConflictingSeries(page: Page) {
  const saved = {
    slug: 'grand-blue-s3', title: 'My saved show', anilistId: 40404, following: true, watchedEpisodes: ['01']
  };
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [libraryKey, JSON.stringify([saved])]);
  await page.reload();
  await view(page, 'Search');
  const afterRefresh = await page.evaluate(key => localStorage.getItem(key), libraryKey);
  expect(JSON.parse(afterRefresh ?? 'null')).toMatchObject([saved]);
  return afterRefresh;
}

test('a reused provider slug cannot remove or change another saved series', async ({ page }) => {
  const original = await loadConflictingSeries(page);
  await search(page, 'Grand Blue');
  await expect(page.getByText(/Saving is disabled to protect your library progress/)).toBeVisible();
  await expect(button(page, 'Add to library')).toBeDisabled();
  await expect(button(page, 'Mark watched')).toBeDisabled();
  await expect(page.getByRole('switch', { name: /Mark episode/ })).toHaveCount(0);
  await expect(button(page, 'Play episode 01 of Grand Blue S3')).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), libraryKey)).toBe(original);
});
