import type { Page } from '@playwright/test';
import { button, expect, search, test } from './preview';

const prompt = (page: Page, device: string) =>
  page.getByRole('dialog', { name: `Use the provider configuration from ${device}?` });
const devices = (page: Page) => page.getByRole('dialog', { name: 'My devices' });
const row = (page: Page, name: string) => page.locator('[data-device]').filter({ hasText: name });

async function enterCode(page: Page, scenario: string) {
  await page.goto('/' + scenario);
  await button(page, 'My devices').click();
  await button(page, 'Enter code').click();
  await page.getByLabel('Code from your other device').fill('spdevice1:preview#preview');
  await button(page, 'Link').click();
}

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

test('entering a code offers the configuration of the other device', async ({ page }) => {
  await enterCode(page, '?providers=none');
  const dialog = prompt(page, 'Desktop');
  await expect(dialog).toContainText('Example sources');
  await expect(dialog).toContainText('2 providers');
  await expect(devices(page)).toHaveCount(0);
  await expect(button(page, 'Use configuration')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('The configuration is ready to use.')).toBeVisible();
  await button(page, 'Done').click();
  await expect(dialog).toHaveCount(0);
  await search(page, 'Grand Blue');
  await expect(button(page, 'Play episode 01 of Grand Blue S3')).toBeVisible();
});

test('showing a code asks after the comparison closes on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?providers=none');
  await button(page, 'My devices').click();
  await button(page, 'Add a device').click();
  await expect(page.getByText('482 917')).toBeVisible();
  await expect(prompt(page, 'Phone')).toHaveCount(0);
  await button(page, 'Codes match').click();
  await expect(prompt(page, 'Phone')).toBeVisible();
  await expect(page.getByText('482 917')).toHaveCount(0);
  for (const name of ['Not now', 'Use configuration']) await expect(button(page, name)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `artifacts/provider-prompt-${test.info().project.name}.png` });
});

test('Not now leaves the device without a configuration and does not ask again', async ({ page }) => {
  await enterCode(page, '?providers=none');
  await button(page, 'Not now').click();
  await expect(prompt(page, 'Desktop')).toHaveCount(0);
  await expect(button(page, 'My devices')).toBeFocused();
  await expect(button(page, 'Add provider configuration')).toBeVisible();
  await button(page, 'My devices').click();
  await expect(devices(page)).toContainText('Desktop');
  await expect(prompt(page, 'Desktop')).toHaveCount(0);
});

test('a failed copy is explained and can be tried again', async ({ page }) => {
  await enterCode(page, '?providers=none&copy=fail');
  await button(page, 'Use configuration').click();
  await expect(prompt(page, 'Desktop').getByRole('alert')).toContainText('could not be reached');
  await expect(button(page, 'Try again')).toBeFocused();
  await button(page, 'Try again').click();
  await expect(button(page, 'Done')).toBeVisible();
});

test('an existing configuration or an existing link never causes a question', async ({ page }) => {
  await enterCode(page, '');
  await expect(devices(page)).toContainText('Desktop');
  await page.goto('/?providers=none&devices=demo');
  await expect(button(page, 'My devices')).toHaveAccessibleDescription('2 online');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

async function linkWithRemote(page: Page) {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?tv&providers=none');
  await pressUntil(page, 'ArrowRight', 'My devices');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Add a device')).toBeEnabled();
  await page.keyboard.press('ArrowDown');
  await pressUntil(page, 'ArrowLeft', 'Add a device');
  await page.keyboard.press('Enter');
  await expect(page.getByText('482 917')).toBeVisible();
  await pressUntil(page, 'ArrowDown', 'Codes match');
  await page.keyboard.press('Enter');
}

test('the remote links, copies and closes the question at TV size', async ({ page }) => {
  await linkWithRemote(page);
  await expect(button(page, 'Use configuration')).toBeFocused();
  await page.screenshot({ path: `artifacts/provider-prompt-tv-${test.info().project.name}.png` });
  await page.keyboard.press('ArrowLeft');
  await expect(button(page, 'Not now')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Done')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Back on the remote equals Not now', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await enterCode(page, '?tv&providers=none');
  await expect(button(page, 'Use configuration')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Add provider configuration')).toBeVisible();
});

test('settings replace the current configuration only after a confirmation', async ({ page }) => {
  await openProviders(page, '?devices=demo');
  const pc = row(page, 'Living room PC');
  await pc.getByRole('button', { name: /^Copy configuration/ }).click();
  await expect(pc.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await pc.getByRole('button', { name: 'Cancel' }).click();
  await expect(pc.getByRole('button', { name: /^Copy configuration/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await pc.getByRole('button', { name: 'Replace configuration' }).click();
  await expect(pc.getByRole('status')).toHaveText('Configuration copied.');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.screenshot({ path: `artifacts/provider-list-${test.info().project.name}.png` });
});

test('a copied file configuration is shown as a file', async ({ page }) => {
  await openProviders(page, '?devices=demo&providers=none&copy=file');
  await row(page, 'Living room PC').getByRole('button').click();
  await expect(row(page, 'Living room PC').getByRole('status')).toHaveText('Configuration copied.');
  await expect(page.getByText('From a file · my-sources.json')).toBeVisible();
  await expect(button(page, 'Refresh')).toHaveCount(0);
});

test('settings explain an offline device and one without a configuration', async ({ page }) => {
  await openProviders(page, '?devices=demo&providers=none');
  await row(page, 'Travel phone').getByRole('button').click();
  await expect(row(page, 'Travel phone').getByRole('alert')).toContainText('Not reachable');
  await row(page, 'Kitchen tablet').getByRole('button').click();
  await expect(row(page, 'Kitchen tablet').getByRole('alert')).toHaveText('Kitchen tablet has no provider configuration.');
  await row(page, 'Living room PC').getByRole('button').click();
  await expect(row(page, 'Living room PC').getByRole('status')).toHaveText('Configuration copied.');
  await expect(page.getByRole('list', { name: 'Torrent provider order' })).toBeVisible();
});

test('settings show no copy list without linked devices', async ({ page }) => {
  await openProviders(page, '');
  await expect(button(page, 'Refresh')).toBeVisible();
  await expect(page.getByText('Copy from another device')).toHaveCount(0);
});
