import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { button, reveal, seconds } from './controls.mjs';

const streamPort = page => page.evaluate(async () => {
  const { callBackend } = await import('/src/lib/backend/invoke.ts');
  return (await callBackend('runtime_info')).streamPort;
});

async function openPanel(page) {
  await reveal(page);
  await button(page, 'VPN').click();
}

async function enterVpn(page) {
  await page.getByRole('radio', { name: /Enter manually/ }).click();
  await page.getByLabel('Server and port').fill('127.0.0.1:9');
  await page.getByLabel('Address').fill('10.14.0.2/16');
  await page.getByLabel('Private key', { exact: true }).fill(randomBytes(32).toString('base64'));
  await page.getByLabel('Server public key').fill(randomBytes(32).toString('base64'));
  await button(page, 'Save VPN').click();
}

async function checkSwitch(page, change) {
  const [before, port] = [await seconds(page), await streamPort(page)];
  await openPanel(page);
  await change(page);
  await expect.poll(() => streamPort(page), { timeout: 40_000 }).not.toBe(port);
  await button(page, 'Close').click();
  await expect.poll(() => seconds(page), { timeout: 30_000 }).toBeGreaterThan(before + 2);
  assert.ok(await seconds(page) < before + 45);
}

export async function checkVpn(page) {
  await reveal(page);
  await button(page, 'Play playback').click();
  await checkSwitch(page, enterVpn);
  await expect(button(page, 'VPN')).toHaveAccessibleDescription(/Connecting|Not connected/);
  await checkSwitch(page, () => page.getByRole('switch', { name: 'Use the VPN for torrents' }).click());
  await expect(button(page, 'VPN')).toHaveAccessibleDescription('Off');
  await reveal(page);
  await button(page, 'Pause playback').click();
  console.log('Passed turning the VPN on and off while an episode plays');
}
