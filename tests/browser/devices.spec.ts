import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'My devices' });
const list = (page: Page) => dialog(page).getByRole('list', { name: 'Linked devices' });
const device = (page: Page, name: string) => list(page).getByRole('listitem').filter({ hasText: name });

async function open(page: Page) {
  await button(page, 'My devices').click();
  await expect(dialog(page)).toBeVisible();
}

async function linked(page: Page) {
  await page.goto('/?devices=demo');
  await expect(button(page, 'My devices')).toHaveAccessibleDescription('2 online');
  await open(page);
  await expect(dialog(page).getByText('2 of 3 online')).toBeVisible();
}

async function checkHeader(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  const devices = button(page, 'My devices');
  const room = page.getByRole('button', { name: /^Room(,|$)/ }).first();
  await expect(devices).toBeInViewport({ ratio: 1 });
  await expect(room).toBeInViewport({ ratio: 1 });
  const a = await devices.boundingBox();
  const b = await room.boundingBox();
  expect(a!.y).toBe(b!.y);
  expect(b!.x - a!.x - a!.width).toBeGreaterThanOrEqual(0);
  expect(b!.x - a!.x - a!.width).toBeLessThan(12);
}

test('My devices sits next to Room and is independent of Account settings', async ({ page }) => {
  for (const [w, h] of [[320, 568], [390, 844], [560, 360], [640, 360], [900, 600], [1440, 900]]) {
    await checkHeader(page, w, h);
  }
  await button(page, 'Account settings').click();
  await expect(page.getByRole('main', { name: 'Account settings' })).toBeVisible();
  await expect(button(page, 'Add a device')).toHaveCount(0);
  await open(page);
  await expect(button(page, 'Add a device')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(button(page, 'My devices')).toBeFocused();
  await expect(page.getByRole('main', { name: 'Account settings' })).toBeVisible();
});

test('the list distinguishes online, idle and offline devices with independent sync status', async ({ page }) => {
  await linked(page);
  const playing = device(page, 'Living room PC');
  const idle = device(page, 'Kitchen tablet');
  await expect(playing).toContainText('Online');
  await expect(playing).toContainText('Playing');
  await expect(playing).toContainText('Sintel · E03');
  await expect(idle).toContainText('Online');
  await expect(idle).toContainText('Synced');
  await expect(idle).not.toContainText('Playing');
  await expect(device(page, 'Travel phone')).toContainText('Offline');
  await expect(button(page, 'Sync now')).toBeEnabled();
});

test('removing a device needs confirmation and updates the online count', async ({ page }) => {
  await linked(page);
  await button(page, 'Remove Kitchen tablet').click();
  await button(page, 'Cancel').click();
  await expect(device(page, 'Kitchen tablet')).toBeVisible();
  await button(page, 'Remove Kitchen tablet').click();
  await button(page, 'Remove device').click();
  await expect(device(page, 'Kitchen tablet')).toHaveCount(0);
  await expect(dialog(page).getByText('1 of 2 online')).toBeVisible();
  await button(page, 'Close').click();
  await expect(button(page, 'My devices')).toHaveAccessibleDescription('1 online');
});

test('joining the exact room shown on a linked device leaves the panel', async ({ page }) => {
  await linked(page);
  await device(page, 'Living room PC').getByRole('button', { name: 'Join here too' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Player', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(button(page, 'Pause playback')).toBeVisible({ timeout: 15_000 });
});

test('a pairing offer is withdrawn when the devices panel closes', async ({ page }) => {
  await open(page);
  await button(page, 'Add a device').click();
  await expect(page.getByLabel('Device code')).toBeVisible();
  await button(page, 'Close').click();
  await open(page);
  await expect(button(page, 'Find nearby')).toBeEnabled();
  await expect(page.getByLabel('Device code')).toHaveCount(0);
});

test('the file sync alternative is still available in My devices', async ({ page }) => {
  await open(page);
  await button(page, 'Sync through a file').click();
  await button(page, 'Create profile file').click();
  await expect(dialog(page)).toContainText('Last file sync');
  await expect(button(page, 'Find nearby')).toHaveCount(0);
  await button(page, 'Disconnect').click();
  await button(page, 'Confirm disconnect').click();
  await button(page, 'Sync through a file').click();
  await button(page, 'Open existing file').click();
  await expect(dialog(page)).toContainText('Last file sync');
});

test('manual code entry and scanning both reach the device list', async ({ page }) => {
  await open(page);
  await button(page, 'Enter code').click();
  await page.getByLabel('Code from your other device').fill('spdevice1:preview#preview');
  await button(page, 'Link').click();
  await expect(device(page, 'Desktop')).toContainText('Online');
  await button(page, 'Disconnect').click();
  await button(page, 'Confirm disconnect').click();
  await button(page, 'Scan QR code').click();
  await expect(device(page, 'Desktop')).toContainText('Online');
});

test('the TV shortcut opens room pairing and the remote without linking the TV to the profile', async ({ page }) => {
  await open(page);
  await dialog(page).getByRole('button', { name: 'Watch on TV' }).click();
  await button(page, 'Connect to Android TV · J7PQ').click();
  await button(page, 'Codes match').click();
  await expect(page.getByRole('main', { name: 'TV remote' })).toBeVisible();
  await button(page, 'My devices').click();
  await expect(list(page)).toHaveCount(0);
  await dialog(page).getByRole('button', { name: /^Open TV remote/ }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('main', { name: 'TV remote' })).toBeVisible();
});
