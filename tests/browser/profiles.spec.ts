import type { Page } from '@playwright/test';
import { button, expect, search, test, view } from './preview';

const avatar = (page: Page, name: string | RegExp = /^Profile: /) => page.getByRole('button', { name });
const row = (page: Page, name: string) => page.getByRole('list', { name: 'Profiles' }).getByRole('listitem').filter({ hasText: name });
const poster = (page: Page) => button(page, 'Open Grand Blue S3');
const library = (page: Page, name: string) => page.getByRole('region', { name: `${name}’s library` });

async function add(page: Page, name: string) {
  await page.getByLabel('New profile', { exact: true }).fill(name);
  await button(page, 'Add profile').click();
}

async function enable(page: Page) {
  await button(page, 'Account settings').click();
  await page.getByRole('switch', { name: 'Use profiles' }).click();
  await page.getByRole('button', { name: /^Rename / }).click();
  await page.getByLabel(/^New name for/).fill('Sem');
  await button(page, 'Save').click();
  await expect(avatar(page, 'Profile: Sem')).toBeVisible();
}

async function choose(page: Page, name: string) {
  await avatar(page).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
  await expect(avatar(page, `Profile: ${name}`)).toBeFocused();
}

async function saveShow(page: Page) {
  await search(page, 'Grand Blue');
  await button(page, 'Add to library').click();
  await view(page, 'Library');
  await expect(poster(page)).toBeVisible();
}

test('profiles are off until someone turns them on', async ({ page }) => {
  await expect(avatar(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'My library' })).toBeVisible();
});

test('each profile opens its own library and the choice survives a restart', async ({ page }) => {
  await enable(page);
  await add(page, 'Mika');
  await saveShow(page);
  await poster(page).click();
  await expect(button(page, 'Back')).toBeVisible();
  await choose(page, 'Mika');
  await expect(library(page, 'Mika')).toBeVisible();
  await expect(page.getByText('Your library is still empty')).toBeVisible();
  await page.reload();
  await expect(library(page, 'Mika')).toBeVisible();
  await choose(page, 'Sem');
  await expect(poster(page)).toBeVisible();
});

test('a search in the library does not carry over to the next person', async ({ page }) => {
  await enable(page);
  await add(page, 'Mika');
  await view(page, 'Library');
  const field = page.getByLabel('Search library and backlog shows');
  await field.fill('blue');
  await choose(page, 'Mika');
  await expect(field).toHaveValue('');
});

test('Manage profiles opens the settings and removal asks first', async ({ page }) => {
  await enable(page);
  await add(page, 'Mika');
  await view(page, 'Library');
  await choose(page, 'Mika');
  await avatar(page).click();
  await page.getByRole('menuitem', { name: 'Manage profiles' }).click();
  await expect(button(page, 'Rename Mika')).toBeFocused();
  await expect(button(page, 'Remove Sem')).toHaveCount(0);
  await button(page, 'Remove Mika').click();
  await expect(page.getByText(/deletes Mika’s library on this device and all linked devices/)).toBeVisible();
  await button(page, 'Remove and delete library').click();
  await expect(row(page, 'Mika')).toHaveCount(0);
  await expect(avatar(page, 'Profile: Sem')).toBeVisible();
});

test('a profile name has to be filled in, short and unique', async ({ page }) => {
  await enable(page);
  for (const [name, message] of [
    ['  ', 'Enter a name.'], ['x'.repeat(41), 'Use at most 40 characters.'], ['sem', 'There is already a profile named sem.']
  ]) {
    await add(page, name);
    await expect(page.getByRole('alert')).toHaveText(message);
  }
  for (let count = 1; count < 12; count++) await add(page, `Person ${count}`);
  await expect(page.getByText(/maximum of 12 profiles/)).toBeVisible();
  await expect(button(page, 'Add profile')).toHaveCount(0);
});

async function pressKeys(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key);
}

async function openTv(page: Page) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/?tv');
  await expect(page.getByRole('tab', { name: 'Library', exact: true })).toBeFocused();
  const reached = avatar(page).and(page.locator(':focus'));
  for (let step = 0; step < 15 && !await reached.count(); step++) await page.keyboard.press('ArrowRight');
  await expect(reached).toBeVisible();
}

test('a TV remote switches profiles, closes the menu with Back and opens the settings', async ({ page }) => {
  await enable(page);
  await add(page, 'Mika');
  await openTv(page);
  await pressKeys(page, 'Enter', 'ArrowDown', 'Enter');
  await expect(library(page, 'Mika')).toBeVisible();
  await expect(avatar(page, 'Profile: Mika')).toBeFocused();
  await pressKeys(page, 'Enter', 'Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(avatar(page, 'Profile: Mika')).toBeFocused();
  await pressKeys(page, 'Enter', 'ArrowDown', 'ArrowDown', 'Enter');
  await expect(button(page, 'Rename Mika')).toBeFocused();
});
