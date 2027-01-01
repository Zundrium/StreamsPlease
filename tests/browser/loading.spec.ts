import type { Page } from '@playwright/test';
import { button, expect, test, view } from './preview';

async function episode(page: Page) {
  await view(page, 'Search');
  const search = page.getByLabel('Search anime', { exact: true });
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
