import type { Page } from '@playwright/test';
import { button, expect, pairTv, search, test, view } from './preview';

const invite = 'sproom2:' + 'd'.repeat(52) + '@euc1-1.relay.n0.iroh.link#' + 'f'.repeat(52);
const qr = (page: Page) => page.getByRole('img', { name: 'QR code to watch on this TV' });
const watch = (page: Page) => page.getByRole('button', { name: 'Watch on TV', exact: true });
const remote = (page: Page) => page.getByRole('main', { name: 'TV remote' });
const roomName = / · [A-Z2-9]{6}$/;

test('Watch on TV is only offered in the player', async ({ page }) => {
  for (const name of ['Library', 'Search', 'Discovery', 'AniList']) {
    await view(page, name);
    await expect(watch(page)).toHaveCount(0);
  }
  await button(page, 'Account settings').click();
  await expect(watch(page)).toHaveCount(0);
  await button(page, 'Room').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(watch(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await view(page, 'Player');
  await expect(page.locator('.app-bar').getByRole('button', { name: 'Watch on TV' })).toHaveCount(0);
  await expect(watch(page)).toHaveCount(1);
});

async function openHostedPlayer(page: Page) {
  await view(page, 'Player');
  await expect(page.getByRole('heading', { name: 'Invite people to your room' })).toBeVisible();
}

test('the empty player pairs a TV at phone and desktop sizes', async ({ page }) => {
  await openHostedPlayer(page);
  for (const [width, height] of [[1440, 900], [320, 568], [640, 360], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await watch(page).scrollIntoViewIfNeeded();
    await expect(watch(page)).toBeInViewport({ ratio: 1 });
  }
  await watch(page).click();
  await button(page, 'Connect to Android TV · J7PQ').click();
  await expect(page.getByText('482 917')).toBeVisible();
  await button(page, 'Codes match').click();
  await expect(remote(page).getByText('You’re hosting')).toBeVisible();
  await expect(remote(page).getByText(roomName)).toBeVisible();
  await expect(button(page, 'Choose a video')).toBeVisible();
});

async function hostFromPlayer(page: Page) {
  await page.setViewportSize({ width: 360, height: 640 });
  await view(page, 'Player');
  await button(page, 'Room').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('You’re hosting')).toBeVisible();
  const label = await dialog.getByRole('heading', { name: roomName }).innerText();
  await button(page, 'Close').click();
  await watch(page).click();
  await button(page, 'Scan QR code').click();
  await expect(remote(page).getByText(label, { exact: true })).toBeVisible();
}

test('the phone hosts an empty room then plays on TV without a local player', async ({ page }) => {
  await hostFromPlayer(page);
  await button(page, 'Choose a video').click();
  await search(page, 'Grand Blue');
  await button(page, 'Add to library').click();
  await button(page, 'Play episode 01 of Grand Blue S3').click();
  await expect(remote(page).getByText('Playing', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(button(page, 'Pause playback')).toHaveCount(0);
  await button(page, 'Pause room').click();
  await expect(button(page, 'Play room')).toBeEnabled();
  await button(page, 'Play room').click();
  await expect(remote(page).getByText('Playing', { exact: true })).toBeVisible();
});

test('scanning from a paused solo video keeps the TV paused in the same room', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await search(page, 'Grand Blue');
  await button(page, 'Play episode 01 of Grand Blue S3').click();
  await button(page, 'Pause playback').click();
  await hostFromPlayer(page);
  await expect(remote(page).getByText('Paused', { exact: true })).toBeVisible();
  await expect(button(page, 'Play room')).toBeEnabled();
  await button(page, 'Watch here too').click();
  await expect(button(page, 'Play playback')).toBeVisible({ timeout: 15_000 });
});

test('pairing on a TV shows a scannable square and Back returns to the player', async ({ page }, info) => {
  const width = info.project.name === 'phone' ? 960 : 1920;
  await page.setViewportSize({ width, height: width * 9 / 16 });
  await pairTv(page);
  await expect(qr(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Android TV · J7PQ', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Scan with StreamsPlease')).toBeInViewport({ ratio: 1 });
  const box = await qr(page).boundingBox();
  expect(box?.width).toBe(box?.height);
  expect(box?.width).toBeGreaterThan(width / 4);
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(button(page, 'Watch on this TV')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Player', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('the TV follows the room, responds to OK and returns to a code on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await pairTv(page, 'watch');
  const screen = page.getByRole('main', { name: 'Watch on this TV' });
  await expect(screen.getByText(/Grand Blue/)).toBeVisible();
  await expect(screen.getByRole('status')).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press('Enter');
  await expect(screen.getByText('Paused', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(qr(page)).toBeVisible();
});

async function scanTv(page: Page) {
  await view(page, 'Player');
  await button(page, 'Join a room').click();
  await page.getByLabel('Join with a code').fill(invite);
  await button(page, 'Join').click();
  await expect(button(page, 'Pause playback')).toBeVisible({ timeout: 15_000 });
  await watch(page).click();
  await button(page, 'Scan QR code').click();
  await expect(page.getByRole('main', { name: 'TV remote' })).toBeVisible();
}

test('the phone controls playback and can switch back to local viewing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await scanTv(page);
  await expect(button(page, 'Pause playback')).toHaveCount(0);
  await button(page, 'Pause room').click();
  await expect(button(page, 'Play room')).toBeVisible();
  await expect(button(page, 'Disconnect phone')).toBeInViewport();
  await button(page, 'Watch here too').click();
  await expect(button(page, 'Play playback')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('main', { name: 'TV remote' })).toHaveCount(0);
});

test('resuming from the remote advances the clock and the phone can leave on its own', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await scanTv(page);
  const remote = page.getByRole('main', { name: 'TV remote' });
  await button(page, 'Pause room').click();
  await button(page, 'Play room').click();
  await expect(remote.getByText('Playing', { exact: true })).toBeVisible();
  const clock = remote.getByText(/^\d+:\d\d$/);
  await expect(clock).not.toHaveText(await clock.innerText());
  await page.setViewportSize({ width: 640, height: 360 });
  await expect(button(page, 'Disconnect phone')).toBeInViewport({ ratio: 1 });
  await button(page, 'Disconnect phone').click();
  await expect(remote).toHaveCount(0);
});
