import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

const tvName = 'Android TV · J7PQ';
const computerName = 'Windows PC · HX6J';
const compare = (page: Page) => page.getByText('482 917');

async function profile(page: Page) {
  await button(page, 'My devices').click();
  await expect(page.getByRole('dialog', { name: 'My devices' })).toBeVisible();
  await expect(button(page, 'Find nearby')).toBeEnabled();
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
    await button(page, 'Find nearby').click();
    await button(page, 'Connect to ' + computerName).click();
    await checkInvitation(page);
  });
}

test('declining one device allows selecting a TV', async ({ page }) => {
  await profile(page);
  await button(page, 'Find nearby').click();
  await button(page, 'Connect to ' + computerName).click();
  await expect(compare(page)).toBeVisible();
  await button(page, 'Decline').click();
  await button(page, 'Connect to ' + tvName).click();
  await expect(page.getByText('Check the code on ' + tvName)).toBeVisible();
  await button(page, 'Codes match').click();
  await expect(page.getByRole('list', { name: 'Linked devices' })).toContainText('Android TV');
});

test('closing a pending match links nothing', async ({ page }) => {
  await profile(page);
  await button(page, 'Find nearby').click();
  await button(page, 'Connect to ' + tvName).click();
  await expect(compare(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await profile(page);
});

test('nearby discovery works in a network preview without randomUUID', async ({ page }) => {
  await page.evaluate(() => { Object.defineProperty(crypto, 'randomUUID', { value: undefined }); });
  await profile(page);
  await button(page, 'Find nearby').click();
  await expect(button(page, 'Connect to ' + computerName)).toBeEnabled();
  await button(page, 'Refresh').click();
  await expect(button(page, 'Connect to ' + computerName)).toBeEnabled();
});

test('find nearby shows computers, phones and TVs and links after matching', async ({ page }) => {
  await profile(page);
  await button(page, 'Find nearby').click();
  await expect(button(page, 'Connect to ' + tvName)).toBeVisible();
  await expect(button(page, 'Connect to Android phone · Y3TZ')).toBeVisible();
  await button(page, 'Connect to ' + computerName).click();
  await expect(compare(page)).toBeVisible();
  await expect(button(page, 'Disconnect')).toHaveCount(0);
  await button(page, 'Codes match').click();
  await expect(page.getByRole('list', { name: 'Linked devices' })).toBeVisible();
  await button(page, 'Disconnect').click();
  await button(page, 'Confirm disconnect').click();
  await expect(button(page, 'Find nearby')).toBeVisible();
});

test('a linked device links another device that shows its code', async ({ page }) => {
  await page.goto('/?devices=demo');
  await profile(page);
  await button(page, 'Find nearby').click();
  await button(page, 'Connect to ' + tvName).click();
  await button(page, 'Codes match').click();
  const devices = page.getByRole('list', { name: 'Linked devices' }).getByRole('listitem');
  await expect(devices).toHaveCount(4);
  await expect(devices.last()).toContainText('Android TV');
  await expect(button(page, 'Enter code')).toBeEnabled();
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
