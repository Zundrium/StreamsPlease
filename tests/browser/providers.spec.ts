import type { Page } from '@playwright/test';
import { button, expect, search, test, view } from './preview';

const url = 'https://example.com/private-key/providers.json';
const field = (page: Page) => page.getByLabel('Configuration URL', { exact: true });
const replacement = (page: Page) => page.getByLabel('New configuration URL', { exact: true });

async function openProviders(page: Page, scenario = '') {
  await page.goto('/' + scenario);
  await button(page, 'Account settings').click();
  const menu = button(page, 'Open settings menu');
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('tab', { name: 'Providers', exact: true }).click();
}

async function switchAllOff(page: Page) {
  for (const label of ['Example Archive', 'Example Index']) {
    const toggle = page.getByRole('switch', { name: `Use ${label}` });
    await toggle.click();
    await expect(toggle).not.toBeChecked();
  }
}

test('details without a source lead to the URL field and show episodes after adding one', async ({ page }) => {
  await page.goto('/?providers=none');
  await search(page, 'Grand Blue');
  await expect(button(page, 'Play episode 01 of Grand Blue S3')).toHaveCount(0);
  await button(page, 'Add provider configuration').click();
  await expect(field(page)).toBeFocused();
  await expect(page.getByRole('list', { name: 'Torrent provider order' })).toHaveCount(0);
  await field(page).fill(url);
  await field(page).press('Enter');
  await expect(button(page, 'Refresh')).toBeFocused();
  await expect(page.getByText(/^2 providers · Updated/)).toBeVisible();
  await search(page, 'Grand Blue');
  await expect(button(page, 'Play episode 01 of Grand Blue S3')).toBeVisible();
  await expect(button(page, 'Add provider configuration')).toHaveCount(0);
});

for (const place of ['Library', 'Search']) {
  test(`${place} shows one action without a source and none with one`, async ({ page }) => {
    await page.goto('/?providers=none');
    await view(page, place);
    await expect(page.getByRole('button', { name: 'Add provider configuration' })).toHaveCount(1);
    await page.goto('/');
    await view(page, place);
    await expect(page.getByRole('button', { name: 'Add provider configuration' })).toHaveCount(0);
  });
}

test('an invalid URL and a failed load keep the input', async ({ page }) => {
  await openProviders(page, '?providers=none');
  await field(page).fill('http://example.com');
  await button(page, 'Add configuration').click();
  await expect(page.getByRole('alert')).toContainText('Enter an https link');
  await expect(field(page)).toHaveValue('http://example.com');
  await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
  await field(page).fill('https://offline.example.com/providers.json');
  await field(page).press('Enter');
  await expect(page.getByRole('alert')).toContainText('could not be reached');
  await expect(field(page)).toHaveValue('https://offline.example.com/providers.json');
});

test('a failed refresh says that the last working version is still in use', async ({ page }) => {
  await openProviders(page, '?providers=error');
  await button(page, 'Refresh').click();
  await expect(page.getByRole('alert')).toContainText('could not be reached. The last working version is still in use.');
  await expect(page.getByRole('switch', { name: 'Use Example Archive' })).toBeChecked();
});

test('a failed change keeps the input and the current configuration', async ({ page }) => {
  await openProviders(page);
  await button(page, 'Change URL').click();
  await replacement(page).fill('https://offline.example.com');
  await replacement(page).press('Enter');
  await expect(page.getByRole('alert')).toContainText('Your current configuration is still in use.');
  await expect(replacement(page)).toHaveValue('https://offline.example.com');
  await expect(page.getByText('Example sources')).toBeVisible();
});

test('a changed URL is masked until it is shown', async ({ page }) => {
  await openProviders(page);
  await button(page, 'Change URL').click();
  await replacement(page).fill(url);
  await button(page, 'Save URL').click();
  await expect(button(page, 'Refresh')).toBeFocused();
  await expect(page.getByText('https://example.com/…')).toBeVisible();
  await expect(page.getByText('private-key')).toHaveCount(0);
  await button(page, 'Show URL').click();
  await expect(page.getByText(url)).toBeVisible();
});

test('removing asks first and hides the provider list', async ({ page }) => {
  await openProviders(page);
  const list = page.getByRole('list', { name: 'Torrent provider order' });
  await button(page, 'Remove').click();
  await button(page, 'Cancel').click();
  await expect(list).toBeVisible();
  await button(page, 'Remove').click();
  await button(page, 'Confirm removal').click();
  await expect(field(page)).toBeFocused();
  await expect(list).toHaveCount(0);
});

test('switched off providers lead back to the provider list', async ({ page }) => {
  await openProviders(page);
  await switchAllOff(page);
  await search(page, 'Grand Blue');
  await button(page, 'Choose providers').click();
  await expect(page.getByRole('switch', { name: 'Use Example Archive' })).toBeFocused();
  await page.keyboard.press('Space');
  await search(page, 'Grand Blue');
  await expect(button(page, 'Play episode 01 of Grand Blue S3')).toBeVisible();
});
