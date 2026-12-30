import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

const tvName = 'Android TV · J7PQ';
const computerName = 'Windows PC · HX6J';
const compare = (page: Page) => page.getByText('482 917');

async function profile(page: Page) {
  await button(page, 'My devices').click();
  await expect(page.getByRole('dialog', { name: 'My devices' })).toBeVisible();
  await expect(button(page, 'Show QR code')).toBeEnabled();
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

for (const [width, height] of [[320, 568], [640, 360]]) {
  test(`incoming invitations stay below profile linking controls at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/?social=invite');
    await profile(page);
    await button(page, 'Connect to ' + computerName).click();
    await checkInvitation(page);
  });
}

test('declining one device allows selecting a TV', async ({ page }) => {
  await profile(page);
  await button(page, 'Connect to ' + computerName).click();
  await expect(compare(page)).toBeVisible();
  await button(page, 'Decline').click();
  await expect(page.getByRole('alert')).toHaveText('Linking was cancelled. Select a device to try again.');
  await button(page, 'Connect to ' + tvName).click();
  await expect(page.getByText('Check the code on ' + tvName)).toBeVisible();
  await button(page, 'Codes match').click();
  await expect(page.getByRole('list', { name: 'Linked devices' })).toContainText('Android TV');
});

test('closing a pending match links nothing', async ({ page }) => {
  await profile(page);
  await button(page, 'Connect to ' + tvName).click();
  await expect(compare(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await profile(page);
  await expect(compare(page)).toHaveCount(0);
});

test('nearby discovery works in a network preview without randomUUID', async ({ page }) => {
  await page.evaluate(() => { Object.defineProperty(crypto, 'randomUUID', { value: undefined }); });
  await profile(page);
  await expect(button(page, 'Connect to ' + computerName)).toBeEnabled();
});

test('opening My devices makes this device visible and lists computers, phones and TVs', async ({ page }) => {
  await profile(page);
  await expect(page.getByText('Visible as Windows PC · DEMO')).toBeVisible();
  await expect(page.getByText('Open My devices on your other device. Both need the same network.')).toBeVisible();
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
  await expect(button(page, 'Connect to Android phone · Y3TZ')).toBeVisible();
  await expect(page.getByText('3 devices found')).toHaveAttribute('role', 'status');
  await button(page, 'Show QR code').click();
  await expect(page.getByLabel('Device code')).toHaveValue(/^spdevice1:/);
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
});

test('a linked device leaves the nearby list and returns after disconnecting', async ({ page }) => {
  await profile(page);
  await button(page, 'Connect to ' + computerName).click();
  await button(page, 'Codes match').click();
  await expect(page.getByRole('list', { name: 'Linked devices' })).toBeVisible();
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
  await expect(button(page, 'Connect to ' + computerName)).toHaveCount(0);
  await button(page, 'Disconnect').click();
  await button(page, 'Confirm disconnect').click();
  await expect(button(page, 'Connect to ' + computerName)).toBeVisible();
});

test('a linked device links another one while its other actions stay available', async ({ page }) => {
  await page.goto('/?devices=demo');
  await profile(page);
  await button(page, 'Connect to ' + tvName).click();
  await expect(compare(page)).toBeInViewport();
  await expect(button(page, 'Sync now')).toBeEnabled();
  await button(page, 'Codes match').click();
  const devices = page.getByRole('list', { name: 'Linked devices' }).getByRole('listitem');
  await expect(devices).toHaveCount(4);
  await expect(devices.last()).toContainText('Android TV');
  await expect(button(page, 'Enter code')).toBeEnabled();
});

test('another device that selects this one still needs approval here', async ({ page }) => {
  await page.goto('/?nearby=request');
  await profile(page);
  await expect(compare(page)).toBeVisible();
  await expect(button(page, 'Cancel')).toHaveCount(0);
  await button(page, 'Decline').click();
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
  await expect(button(page, 'Disconnect')).toHaveCount(0);
});

test('checks appear after ten seconds without results', async ({ page }) => {
  await page.goto('/?nearby=empty');
  await page.clock.install();
  await profile(page);
  await expect(page.getByText('Searching your network…')).toBeVisible();
  await page.clock.runFor(9_000);
  await expect(page.getByText('VPN is off.')).toHaveCount(0);
  await page.clock.runFor(1_500);
  await expect(page.getByText('VPN is off.')).toBeVisible();
  await expect(page.getByText('Searching your network…')).toBeVisible();
});

test('a blocked network points to the QR code, which still works', async ({ page }) => {
  await page.goto('/?nearby=blocked');
  await profile(page);
  await expect(page.getByText('Nearby discovery is unavailable.')).toBeVisible();
  await button(page, 'Show QR code').click();
  await expect(page.getByRole('img', { name: 'QR code to link your other device' })).toBeVisible();
  await expect(page.getByLabel('Device code')).toHaveValue(/^spdevice1:/);
  await button(page, 'Try again').click();
  await expect(page.getByText('Nearby discovery is unavailable.')).toBeVisible();
});

async function hide(page: Page, hidden: boolean) {
  await page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('hiding the app stops discovery until it returns', async ({ page }) => {
  await profile(page);
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
  await hide(page, true);
  await expect(button(page, 'Connect to ' + tvName)).toHaveCount(0);
  await expect(page.getByText('Visible as')).toHaveCount(0);
  await hide(page, false);
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
});

test('the TV remote keeps its place when the list changes', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?tv&nearby=changing');
  await profile(page);
  await button(page, 'Connect to Android phone · Y3TZ').focus();
  await expect(button(page, 'Connect to ' + computerName)).toHaveCount(0, { timeout: 8_000 });
  await expect(button(page, 'Connect to Android phone · Y3TZ')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(button(page, 'Connect to ' + tvName)).toBeFocused();
  await expect(button(page, 'Scan QR code')).toHaveCount(0);
});

test('focus moves to a neighbour when the focused device disappears', async ({ page }) => {
  await page.goto('/?nearby=changing');
  await profile(page);
  await button(page, 'Connect to ' + computerName).focus();
  await expect(button(page, 'Connect to ' + computerName)).toHaveCount(0, { timeout: 8_000 });
  await expect(button(page, 'Connect to Android phone · Y3TZ')).toBeFocused();
});

test('a TV shows a QR code that fills at least 45% of its height', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?tv');
  await profile(page);
  await button(page, 'Show QR code').click();
  const image = page.getByRole('img', { name: 'QR code to link your other device' });
  await expect(image).toBeInViewport({ ratio: 0.99 });
  const { width } = (await image.boundingBox())!;
  const units = Number((await image.getAttribute('viewBox'))!.split(' ')[2]);
  expect(width * (units - 8) / units).toBeGreaterThan(540 * 0.45);
  expect(width % units).toBe(0);
  await expect(page.getByText('Scan this code with your phone.')).toBeVisible();
});
