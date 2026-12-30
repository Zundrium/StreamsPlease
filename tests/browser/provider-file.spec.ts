import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

const chosen = (page: Page) => page.getByText('From a file · my-sources.json');

async function openProviders(page: Page, scenario: string) {
  await page.goto('/' + scenario);
  await button(page, 'Account settings').click();
  const menu = button(page, 'Open settings menu');
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('tab', { name: 'Providers', exact: true }).click();
}

async function pressUntil(page: Page, key: string, name: string) {
  const target = button(page, name);
  for (let step = 0; step < 12; step++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

test('a file adds a configuration without a URL or a refresh on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openProviders(page, '?providers=none');
  await button(page, 'Choose file').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `artifacts/provider-file-form-${test.info().project.name}.png` });
  await button(page, 'Choose file').click();
  await expect(chosen(page)).toBeVisible();
  await expect(button(page, 'Choose file')).toBeFocused();
  for (const name of ['Refresh', 'Show URL']) await expect(button(page, name)).toHaveCount(0);
  for (const name of ['Change URL', 'Choose file', 'Remove']) await expect(button(page, name)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `artifacts/provider-file-${test.info().project.name}.png` });
});

test('a file and a URL replace each other', async ({ page }) => {
  await openProviders(page, '');
  await button(page, 'Choose file').click();
  await expect(chosen(page)).toBeVisible();
  await button(page, 'Change URL').click();
  await page.getByLabel('New configuration URL', { exact: true }).fill('https://example.com/providers.json');
  await button(page, 'Save URL').click();
  await expect(page.getByText('https://example.com/…')).toBeVisible();
  await expect(button(page, 'Refresh')).toBeFocused();
});

test('cancelling the picker changes nothing', async ({ page }) => {
  await openProviders(page, '?file=cancel');
  await button(page, 'Choose file').click();
  await expect(button(page, 'Opening…')).toHaveCount(0);
  await expect(page.getByText('https://example.com/…')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(button(page, 'Choose file')).toBeFocused();
});

test('a bad file is explained and the old configuration stays', async ({ page }) => {
  await openProviders(page, '?file=invalid');
  await button(page, 'Choose file').click();
  await expect(page.getByRole('alert')).toContainText('The file was not used');
  await expect(page.getByRole('alert')).toContainText('not valid JSON. Your current configuration is still in use.');
  await expect(page.getByText('https://example.com/…')).toBeVisible();
});

test('a bad first file does not mark the URL as wrong', async ({ page }) => {
  await openProviders(page, '?providers=none&file=invalid');
  await button(page, 'Choose file').click();
  await expect(page.getByRole('alert')).toContainText('not valid JSON');
  await expect(page.getByLabel('Configuration URL', { exact: true })).toHaveAttribute('aria-invalid', 'false');
});

test('the remote reaches and uses Choose file', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await openProviders(page, '?tv');
  await button(page, 'Refresh').focus();
  await pressUntil(page, 'ArrowRight', 'Choose file');
  await page.screenshot({ path: `artifacts/provider-file-tv-${test.info().project.name}.png` });
  await page.keyboard.press('Enter');
  await expect(chosen(page)).toBeVisible();
  await expect(button(page, 'Choose file')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Remove')).toBeFocused();
});

test('a TV without a picker points to a linked device', async ({ page }) => {
  await openProviders(page, '?tv&providers=none&file=unavailable');
  await expect(page.getByText('This TV cannot open files.')).toContainText('My devices');
  await expect(button(page, 'Choose file')).toHaveCount(0);
});
