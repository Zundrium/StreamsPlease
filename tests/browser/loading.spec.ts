import type { Page } from '@playwright/test';
import { button, expect, test, view } from './preview';

async function episode(page: Page, tv = false) {
  await view(page, 'Search');
  const search = page.getByLabel('Search anime', { exact: true });
  if (tv) await search.press('Enter');
  await search.fill('Fool Night');
  await search.press('Enter');
  await button(page, 'Open Fool Night').click();
  await button(page, 'Play episode 01 of Fool Night').click();
}

test('solo startup shows a named pack, its own buffer, and live changes before playback', async ({ page }) => {
  await page.goto('/?loading=demo');
  await episode(page);
  const loader = page.getByRole('region', { name: 'Loading video' });
  await expect(loader.getByRole('link', { name: /Fool Night S01/ })).toBeVisible();
  await expect(button(page, 'Try different release')).toBeInViewport({ ratio: 1 });
  await expect(loader).toContainText('Seeders listed');
  await expect(loader).toContainText('Connecting to peers');
  await expect(loader).toContainText('Buffering video', { timeout: 8_000 });
  await expect(loader).toContainText('received');
  await expect(loader.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow', '0');
  await expect(loader).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByRole('group', { name: 'Stream', exact: true })).toBeVisible();
});

test('room progress includes each viewer’s own transfer and the shared seed estimate', async ({ page }) => {
  await page.goto('/?social=visitors&loading=demo');
  await view(page, 'Player');
  await expect(button(page, 'Room, 3 people')).toBeVisible();
  await episode(page);
  const room = page.getByRole('region', { name: 'Getting everyone ready' });
  await expect(room).toContainText('42 seeders listed');
  await expect(room.getByRole('progressbar')).toHaveCount(3);
  const rows = room.getByRole('listitem');
  await expect(rows.filter({ hasText: '(you)' })).toContainText('KiB/s');
  await expect(rows.filter({ hasText: 'Alice' })).toContainText('MiB/s');
  await expect(rows.filter({ hasText: 'Mika' })).toContainText(/peers?.*KiB\/s/);
  await expect(button(page, 'Play anyway')).toBeInViewport({ ratio: 1 });
  await expect(button(page, 'Try different release')).toHaveCount(0);
});

test('TV room preparation keeps all three progress rows and the queue in reach', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?tv&social=visitors&loading=demo');
  await view(page, 'Player');
  await expect(button(page, 'Room, 3 people')).toBeVisible();
  await episode(page, true);
  const rows = page.getByRole('list', { name: 'Everyone’s progress' });
  await expect(rows.getByRole('progressbar')).toHaveCount(3);
  await expect(button(page, 'Open queue')).toBeVisible();
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => rows.evaluate(list => list.scrollHeight - list.clientHeight)).toBe(0);
    await expect(button(page, 'Play anyway')).toBeInViewport({ ratio: 1 });
  }
});
