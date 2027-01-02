import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

const SIZE = 60;
const DATE = '2026-07-01T00:00:00.000Z';
const cards = (page: Page) => page.getByRole('button', { name: /^Open Series \d+$/ });
const waiting = (page: Page) => page.locator('.card-waiting');

const entries = Array.from({ length: SIZE }, (_, index) => ({
  slug: `series-${index}`, title: `Series ${index}`, imageUrl: '', following: true, status: 'RELEASING', episodeCount: 12,
  availableEpisodes: ['01', '02', '03'], watchedEpisodes: ['01'], addedAt: DATE, updatedAt: DATE
}));

async function openLibrary(page: Page, address: string) {
  await page.evaluate(library => localStorage.setItem('streamsplease.library.v2', library), JSON.stringify(entries));
  await page.goto(address);
  await expect(cards(page)).toHaveCount(SIZE);
}

async function openTv(page: Page) {
  await page.setViewportSize({ width: 960, height: 540 });
  await openLibrary(page, '/?tv');
  await expect(page.getByRole('tab', { name: 'Library', exact: true })).toBeFocused();
}

async function hold(page: Page, key: string, until: () => Promise<boolean>) {
  for (let step = 0; step < 400 && !await until(); step++) await page.keyboard.down(key);
  await page.keyboard.up(key);
}

const position = (page: Page) => page.getByLabel('My library', { exact: true }).evaluate(list => list.scrollTop);

function inLastRow() {
  const row = [...document.querySelectorAll('.poster-card')].at(-1)!.getBoundingClientRect().top;
  const card = document.activeElement!.closest('.poster-card');
  return card !== null && Math.abs(card.getBoundingClientRect().top - row) < 1;
}

test('TV grids double the poster count and the D-pad moves directly between titles', async ({ page }) => {
  await openTv(page);
  await expect(page.locator('.poster-card [data-series-action]')).toHaveCount(0);
  for (const [width, height, count] of [[960, 540, 8], [1280, 720, 10], [1920, 1080, 12]]) {
    await page.setViewportSize({ width, height });
    const grid = page.locator('.poster-grid').first();
    expect(await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(count);
    await cards(page).first().focus();
    await page.keyboard.press('ArrowRight');
    await expect(cards(page).nth(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(cards(page).nth(count + 1)).toBeFocused();
  }
});

test('holding Down reaches the last row and never focuses an unfinished card', async ({ page }) => {
  await openTv(page);
  expect(await waiting(page).count()).toBeGreaterThan(SIZE / 2);
  const last = page.locator('.poster-card').last();
  const lastRow = async () => {
    await expect(page.locator('.card-waiting:has(:focus)')).toHaveCount(0);
    return page.evaluate(inLastRow);
  };
  await hold(page, 'ArrowDown', lastRow);
  expect(await lastRow()).toBe(true);
  await hold(page, 'ArrowRight', () => last.locator(':focus').count().then(Boolean));
  await expect(last.locator(':focus')).toBeInViewport();
  await expect(waiting(page)).toHaveCount(0);
});

test('Back from details returns to the same card and scroll position', async ({ page }) => {
  await openTv(page);
  const card = button(page, 'Open Series 25');
  await card.focus();
  await expect(page.locator('.card-waiting:has(:focus)')).toHaveCount(0);
  const before = await position(page);
  await page.keyboard.press('Enter');
  await expect(card).toBeHidden();
  await expect(page.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  expect(Math.abs(await position(page) - before)).toBeLessThan(100);
});

function openAtOnce(card: HTMLElement) {
  const list = card.closest('[data-kept-page]')!;
  card.focus();
  card.click();
  requestAnimationFrame(() => list.setAttribute('data-waiting', String(list.querySelectorAll('.card-waiting').length)));
}

test('a card opened before its row is complete leaves the hidden list alone until Back', async ({ page }) => {
  await openTv(page);
  const card = button(page, 'Open Series 40');
  await card.evaluate(openAtOnce);
  await expect(page.locator('[data-content-state="media-enabled"]')).toBeVisible();
  const list = page.locator('[data-kept-page="hidden"]');
  const before = Number(await list.getAttribute('data-waiting'));
  expect(before).toBeGreaterThan(SIZE / 2);
  await expect(list.locator('.card-waiting')).toHaveCount(before);
  await page.keyboard.press('Escape');
  await expect(card).toBeInViewport();
  await expect(waiting(page).filter({ has: page.getByLabel('Open Series 40', { exact: true }) })).toHaveCount(0);
});

test('every card is complete without a TV and Back keeps the scroll position', async ({ page }) => {
  await openLibrary(page, '/');
  await expect(waiting(page)).toHaveCount(0);
  const card = button(page, 'Open Series 40');
  await card.scrollIntoViewIfNeeded();
  const before = await position(page);
  await card.click();
  await expect(card).toBeHidden();
  await button(page, 'Back').click();
  await expect(card).toBeInViewport();
  expect(await position(page)).toBe(before);
});
