import type { Page } from '@playwright/test';
import { button, expect, pairTv, test, view } from './preview';

const tvName = 'Android TV · J7PQ';
const computerName = 'Windows PC · HX6J';
const compare = (page: Page) => page.getByText('482 917');
const remote = (page: Page) => page.getByRole('main', { name: 'TV remote' });

async function profile(page: Page) {
  await button(page, 'My devices').click();
  await expect(page.getByRole('dialog', { name: 'My devices' })).toBeVisible();
  await expect(button(page, 'Find nearby')).toBeEnabled();
}

async function tv(page: Page, scenario: string) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await pairTv(page, scenario);
}

async function watchOnTv(page: Page) {
  await view(page, 'Player');
  await button(page, 'Watch on TV').click();
}

async function checkInvitation(page: Page) {
  const notice = page.getByRole('region', { name: 'Room invitation' });
  const codes = page.getByRole('region', { name: 'Compare pairing codes' });
  await expect(notice).toBeVisible();
  await expect(codes).toBeVisible();
  const area = await codes.boundingBox();
  const request = await notice.boundingBox();
  expect(request!.y).toBeGreaterThanOrEqual(area!.y + area!.height);
  await button(page, 'Codes match').click({ trial: true });
  await button(page, 'Accept & join').click({ trial: true });
}

test('a room invitation cannot cover the TV code or block approval in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto('/?social=invite');
  await watchOnTv(page);
  await button(page, 'Connect to ' + tvName).click();
  await checkInvitation(page);
});

test('incoming invitations stay below profile linking controls on small phones', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?social=invite');
  await profile(page);
  await button(page, 'Find nearby').click();
  await button(page, 'Connect to ' + computerName).click();
  await checkInvitation(page);
});

test('the TV can be selected on the LAN without a working relay', async ({ page }) => {
  await tv(page, 'local');
  await expect(page.getByText(tvName)).toBeInViewport();
  await expect(page.getByText(/QR code needs an internet connection/)).toBeInViewport();
  await expect(page.getByRole('img', { name: 'QR code to watch on this TV' })).toHaveCount(0);
});

test('the TV still offers QR pairing when LAN discovery is unavailable', async ({ page }) => {
  await tv(page, 'pair&nearby=blocked');
  await expect(page.getByText('Nearby pairing is unavailable.')).toBeInViewport();
  await expect(page.getByRole('img', { name: 'QR code to watch on this TV' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(tvName)).toHaveCount(0);
});

test('TV playback keys cannot approve a nearby pairing', async ({ page }) => {
  await tv(page, 'pair');
  await expect(compare(page)).toBeVisible();
  for (const key of [' ', 'MediaPlayPause', 'MediaPlay', 'MediaPause']) {
    await page.evaluate(key => window.dispatchEvent(new KeyboardEvent('keydown', { key })), key);
    await expect(button(page, 'OK if the codes match')).toBeVisible();
  }
});

test('the TV remote can decline an incoming request and retain the current offer', async ({ page }) => {
  await tv(page, 'pair');
  await expect(compare(page)).toBeInViewport();
  await expect(page.getByText('Press Back to cancel')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(compare(page)).toHaveCount(0);
  await expect(page.getByText(tvName)).toBeInViewport();
});

test('pressing OK confirms a TV pairing and enters the room', async ({ page }) => {
  await tv(page, 'pair');
  await expect(compare(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Grand Blue/)).toBeVisible();
  await expect(compare(page)).toHaveCount(0);
});

test('nearby selection allows declining then selecting a different TV', async ({ page }) => {
  await watchOnTv(page);
  await button(page, 'Connect to ' + tvName).click();
  await expect(compare(page)).toBeVisible();
  await expect(remote(page)).toHaveCount(0);
  await button(page, 'Decline').click();
  await button(page, 'Connect to Android TV · BT5D').click();
  await expect(page.getByText('Check the code on Android TV · BT5D')).toBeVisible();
  await button(page, 'Codes match').click();
  await expect(remote(page)).toBeVisible();
});

test('closing a pending match leaves the player and room untouched', async ({ page }) => {
  await watchOnTv(page);
  await button(page, 'Connect to ' + tvName).click();
  await expect(compare(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Watch on TV')).toBeEnabled();
  await expect(remote(page)).toHaveCount(0);
});

test('the QR scanner remains available if discovery is blocked', async ({ page }) => {
  await page.goto('/?nearby=blocked');
  await watchOnTv(page);
  await expect(page.getByText(/Nearby discovery is unavailable/)).toBeVisible();
  await button(page, 'Scan QR code').click();
  await expect(remote(page)).toBeVisible();
});

test('nearby discovery works in a network preview without randomUUID', async ({ page }) => {
  await page.evaluate(() => { Object.defineProperty(crypto, 'randomUUID', { value: undefined }); });
  await profile(page);
  await button(page, 'Find nearby').click();
  await expect(button(page, 'Connect to ' + computerName)).toBeEnabled();
  await button(page, 'Refresh').click();
  await expect(button(page, 'Connect to ' + computerName)).toBeEnabled();
});

test('find nearby only shows profile devices and links after matching', async ({ page }) => {
  await profile(page);
  await button(page, 'Find nearby').click();
  await expect(button(page, 'Connect to ' + tvName)).toHaveCount(0);
  await button(page, 'Connect to ' + computerName).click();
  await expect(compare(page)).toBeVisible();
  await expect(button(page, 'Disconnect')).toHaveCount(0);
  await button(page, 'Codes match').click();
  await expect(page.getByRole('list', { name: 'Linked devices' })).toBeVisible();
  await expect(button(page, 'Find nearby')).toHaveCount(0);
  await button(page, 'Disconnect').click();
  await button(page, 'Confirm disconnect').click();
  await expect(button(page, 'Find nearby')).toBeVisible();
});

test('profile offers show a QR code and require consent to a nearby match', async ({ page }) => {
  await profile(page);
  await button(page, 'Add a device').click();
  await expect(page.getByText('Visible as ' + computerName)).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code to link your other device' })).toBeVisible();
  await expect(compare(page)).toBeVisible();
  await expect(button(page, 'Cancel pairing')).toHaveCount(0);
  await button(page, 'Decline').click();
  await expect(button(page, 'Copy')).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(button(page, 'Find nearby')).toBeVisible();
  await expect(button(page, 'Disconnect')).toHaveCount(0);
});

test('a blocked profile advertisement preserves the manual code and QR image', async ({ page }) => {
  await page.goto('/?nearby=blocked');
  await profile(page);
  await button(page, 'Add a device').click();
  await expect(page.getByText('Nearby discovery is unavailable.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code to link your other device' })).toBeVisible();
  await expect(page.getByLabel('Device code')).toHaveValue(/^spdevice1:/);
  await button(page, 'Cancel').click();
  await expect(button(page, 'Enter code')).toBeEnabled();
});
