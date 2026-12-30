import { expect, test as playwright, type Page } from '@playwright/test';

export { expect };

export const test = playwright.extend({
  page: async ({ page }, use) => {
    await page.route('https://**', route => route.abort());
    await page.goto('/');
    await expect(page.getByRole('tab', { name: 'Library', exact: true })).toBeVisible();
    await use(page);
    expect(await page.pageErrors()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()?.width);
  }
});

export function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true }).first();
}

export async function view(page: Page, name: string) {
  const tab = page.getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

export async function pairTv(page: Page, scenario = '') {
  await page.goto('/?tv=' + scenario);
  await view(page, 'Player');
  await button(page, 'Watch on this TV').click();
  await expect(page.getByRole('main', { name: 'Watch on this TV' })).toBeVisible();
}

export async function search(page: Page, title: string) {
  await view(page, 'Search');
  const input = page.getByLabel('Search anime', { exact: true });
  await input.fill(title);
  await input.press('Enter');
  await button(page, `Open ${title} S3`).click();
}
