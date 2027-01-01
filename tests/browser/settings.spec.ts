import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';

async function settings(page: Page, name: string) {
  await button(page, 'Account settings').click();
  const menu = button(page, 'Open settings menu');
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('tab', { name, exact: true }).click();
}

test('the quality choice supports arrow keys and persists after reload', async ({ page }) => {
  await settings(page, 'Playback');
  const group = page.getByRole('radiogroup', { name: 'Preferred quality', exact: true });
  const selected = group.getByRole('radio', { name: /720p/ });
  await group.getByRole('radio', { name: /1080p/ }).press('ArrowUp');
  await expect(selected).toBeFocused();
  await expect(selected).toBeChecked();
  await page.reload();
  await settings(page, 'Playback');
  await expect(selected).toBeChecked();
});

test('HDR is automatic on a compatible display and the per-device switch persists', async ({ page }) => {
  await page.goto('/?hdr=1');
  await settings(page, 'Playback');
  const toggle = page.getByRole('switch', { name: 'Prefer HDR on this device' });
  await expect(toggle).toBeChecked();
  await expect(page.getByText('Simulating an HDR display in preview.')).toBeVisible();
  await toggle.press('Space');
  await expect(toggle).not.toBeChecked();
  await page.reload();
  await settings(page, 'Playback');
  await expect(toggle).not.toBeChecked();
});

test('the seeding controls retain their independent selections', async ({ page }) => {
  await settings(page, 'Seeding & cache');
  const ratio = page.getByRole('radiogroup', { name: 'Seeding ratio' });
  const limit = page.getByRole('radiogroup', { name: 'Upload limit' });
  const twice = ratio.getByRole('radio', { name: /^2\.00×/ });
  await twice.click();
  await expect(twice).toBeChecked();
  const preset = limit.getByRole('radio').nth(1);
  await preset.click();
  await expect(preset).toBeChecked();
  await expect(twice).toBeChecked();
});

test('a custom upload limit can be applied and cleared', async ({ page }) => {
  await settings(page, 'Seeding & cache');
  const input = page.getByRole('spinbutton', { name: 'Custom upload limit in KiB per second' });
  const apply = button(page, 'Set limit');
  await input.fill('333');
  await apply.click();
  await expect(page.getByText('333 KiB/s', { exact: true })).toBeVisible();
  await input.clear();
  await apply.click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  const unlimited = page.getByRole('radio', { name: 'Unlimited' });
  await unlimited.click();
  await expect(unlimited).toBeChecked();
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
});
