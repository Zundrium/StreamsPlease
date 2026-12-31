import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

const key = 'A'.repeat(43) + '=';
const icon = (page: Page) => page.getByRole('button', { name: 'VPN', exact: true });
const toggle = (page: Page) => page.getByRole('switch', { name: 'Use the VPN for torrents' });

async function openVpn(page: Page, scenario: string) {
  await page.goto('/' + scenario);
  await icon(page).click();
}

async function saveFile(page: Page) {
  await button(page, 'Choose file').click();
  await expect(page.getByText('nl-ams.example.com:51820')).toBeVisible();
  await page.getByLabel('Private key', { exact: true }).fill(key);
  await button(page, 'Save VPN').click();
}

async function enterCode(page: Page, scenario: string) {
  await page.goto('/' + scenario);
  await button(page, 'My devices').click();
  await button(page, 'Enter code').click();
  await page.getByLabel('Code from your other device').fill('spdevice1:preview#preview');
  await button(page, 'Link').click();
}

test('a file fills the server and the key is entered separately', async ({ page }) => {
  await openVpn(page, '');
  await expect(button(page, 'Save VPN')).toBeDisabled();
  await saveFile(page);
  await expect(toggle(page)).toBeChecked();
  await expect(page.locator('#vpn-connection')).toHaveText('Connected');
});

test('the server can be entered by hand and a wrong key is explained', async ({ page }) => {
  await openVpn(page, '');
  await page.getByRole('radio', { name: /Enter manually/ }).click();
  await page.getByLabel('Server and port').fill('nl.example.com:51820');
  await page.getByLabel('Address').fill('10.14.0.2/16');
  await page.getByLabel('Private key', { exact: true }).fill('wrong');
  await page.getByLabel('Server public key').fill(key);
  await page.screenshot({ path: `artifacts/vpn-form-${test.info().project.name}.png` });
  await button(page, 'Save VPN').click();
  await expect(page.getByRole('alert')).toContainText('invalid PrivateKey');
  await page.getByLabel('Private key', { exact: true }).fill(key);
  await button(page, 'Save VPN').click();
  await expect(page.getByText('WireGuard · nl.example.com')).toBeVisible();
});

test('the icon always shows the status and the VPN can be removed', async ({ page }) => {
  await openVpn(page, '');
  await saveFile(page);
  await expect(page.getByText('Connected', { exact: true }).last()).toBeVisible();
  await button(page, 'Close').click();
  await expect(icon(page)).toHaveAccessibleDescription('Connected');
  await page.screenshot({ path: `artifacts/vpn-icon-${test.info().project.name}.png` });
  await icon(page).click();
  await button(page, 'Remove').click();
  await button(page, 'Confirm removal').click();
  await expect(button(page, 'Save VPN')).toBeVisible();
});

test('the VPN turns off at once on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openVpn(page, '?vpn=on');
  await toggle(page).click();
  await expect(page.locator('#vpn-connection')).toHaveText('Off');
  await page.screenshot({ path: `artifacts/vpn-phone-${test.info().project.name}.png` });
});

test('a damaged VPN blocks torrents until it is removed', async ({ page }) => {
  await openVpn(page, '?vpn=damaged');
  await expect(page.getByRole('dialog').getByText('Torrents are blocked', { exact: true })).toBeVisible();
  await button(page, 'Remove VPN').click();
  await expect(page.getByRole('dialog').getByText('Torrents are blocked', { exact: true })).toHaveCount(0);
});

test('a new link offers the VPN and the providers with a separate choice', async ({ page }) => {
  await enterCode(page, '?providers=none&vpn=offer');
  const dialog = page.getByRole('dialog', { name: 'Use the setup from Desktop?' });
  await expect(dialog).toContainText('nl-ams.example.com');
  await dialog.getByRole('switch', { name: 'Use the provider configuration' }).click();
  await page.screenshot({ path: `artifacts/vpn-prompt-${test.info().project.name}.png` });
  await button(page, 'Use selected').click();
  await expect(dialog).toContainText('Torrents now use the VPN.');
  await button(page, 'Done').click();
  await expect(button(page, 'Add provider configuration')).toBeVisible();
});

test('settings copy the VPN from a linked device', async ({ page }) => {
  await openVpn(page, '?devices=demo&vpn=offer');
  await button(page, 'Copy VPN from Living room PC').click();
  await expect(page.getByText('VPN copied.')).toBeVisible();
  await expect(toggle(page)).toBeChecked();
});
