import type { Page } from '@playwright/test';
import { button, expect, test } from './preview';
import { openFilm } from './film';

async function playSlowly(page: Page, scenario: string) {
  await page.clock.install();
  await openFilm(page, scenario);
  await button(page, 'Play movie: Example Film').click();
  await expect(page.getByRole('group', { name: 'Stream', exact: true })).toBeAttached();
}

const badge = (page: Page, level: string) => page.locator(`[data-buffer-level="${level}"]`);

test('a healthy download shows no warning', async ({ page }) => {
  await playSlowly(page, '');
  await page.clock.runFor(45_000);
  await expect(page.locator('[data-buffer-level]')).toHaveCount(0);
});

test('a yellow warning fades with the controls', async ({ page }) => {
  await playSlowly(page, '&ready=8');
  await page.clock.runFor(40_000);
  await expect(badge(page, 'yellow')).toHaveCount(1);
  await expect(page.locator('[inert]').filter({ has: badge(page, 'yellow') })).toHaveCount(1);
  await page.mouse.move(200, 300);
  await expect(badge(page, 'yellow')).toBeInViewport({ ratio: 1 });
  await expect(badge(page, 'yellow')).toContainText(/Slow download · \d min ready/);
  await expect(page.getByRole('status', { name: 'Download warning' })).toContainText('less than 10 minutes');
});

test('an orange warning stays visible without the controls', async ({ page }) => {
  await playSlowly(page, '&ready=4&rate=0');
  await page.clock.runFor(40_000);
  await expect(badge(page, 'orange').last()).toBeInViewport({ ratio: 1 });
  await expect(badge(page, 'orange').last()).toContainText('Download stalled · 3 min ready');
  await expect(page.locator('[inert]').filter({ has: badge(page, 'orange') })).toHaveCount(1);
  await page.mouse.move(200, 300);
  await expect(badge(page, 'orange')).toHaveCount(1);
});

test('a long stall offers other releases after 12 seconds', async ({ page }) => {
  await playSlowly(page, '&ready=0.2&rate=0.1');
  await page.clock.runFor(18_000);
  await expect(page.getByText('Buffering', { exact: true })).toBeVisible();
  await expect(badge(page, 'red').last()).toBeInViewport({ ratio: 1 });
  await expect(button(page, 'Try lower quality without HDR')).toHaveCount(0);
  await page.clock.runFor(14_000);
  await expect(page.getByText('The app keeps trying', { exact: false })).toBeVisible();
  await expect(button(page, 'Try next best HDR')).toBeInViewport({ ratio: 1 });
});

test('a download known to be slow offers other releases as soon as it stalls', async ({ page }) => {
  await playSlowly(page, '&ready=0.6&rate=0.1');
  await page.clock.runFor(34_000);
  await expect(page.getByText('Buffering', { exact: true })).toHaveCount(0);
  for (let second = 0; second < 30 && !await page.getByText('Buffering', { exact: true }).isVisible(); second++) {
    await page.clock.runFor(1_000);
  }
  await page.clock.runFor(2_000);
  await expect(button(page, 'Try next best HDR')).toBeInViewport({ ratio: 1 });
});

test('a lower quality copy keeps the position', async ({ page }) => {
  await playSlowly(page, '&ready=0.2&rate=0.1');
  await page.clock.runFor(35_000);
  await button(page, 'Try lower quality without HDR').click();
  await page.evaluate(() => history.replaceState({}, '', '/?hdr=1'));
  await page.clock.runFor(2_000);
  await page.mouse.move(200, 300);
  await expect(page.getByRole('group', { name: 'Stream', exact: true })).toContainText('1080p');
  const position = page.getByRole('slider', { name: /position|timeline|seek/i }).first();
  expect(Number(await position.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await expect(page.locator('[data-buffer-level]')).toHaveCount(0);
});
