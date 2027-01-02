import type { Page } from '@playwright/test';
import { button, expect, search, test, view } from './preview';

async function chooseTrack(page: Page, label: string, name: string) {
  const trigger = page.getByLabel(label, { exact: true });
  await trigger.click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(trigger).toHaveText(name);
}

async function startEpisode(page: Page) {
  await search(page, 'Grand Blue');
  await button(page, 'Add to library').click();
  await button(page, 'Play episode 01 of Grand Blue S3').click();
  await expect(button(page, 'Pause playback')).toBeVisible();
}

test('open every page and return from a dialog to the room', async ({ page }) => {
  for (const name of ['Player', 'Library', 'Search', 'Discovery', 'AniList', 'Cinemeta']) await view(page, name);
  await button(page, 'Account settings').click();
  await page.getByRole('button', { name: /Friends/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await view(page, 'Player');
  await expect(button(page, 'Play a link')).toBeVisible();
});

test('open related seasons from a search result', async ({ page }) => {
  await search(page, 'Mushoku Tensei');
  await button(page, 'Timeline').click();
  await expect(page.getByText('Series timeline', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Timeline')).toBeVisible();
});

test('play a different season from the library timeline', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 375, height: 812 });
  await search(page, 'Mushoku Tensei');
  await button(page, 'Add to library').click();
  await view(page, 'Library');
  await button(page, 'Open Mushoku Tensei S3').click();
  await button(page, 'Timeline').click();
  const second = page.getByRole('button', { name: /^Open Mushoku Tensei S2,/ });
  await expect(second).toBeVisible();
  expect(await second.evaluate(card => card.clientHeight)).toBeGreaterThan(100);
  await second.click();
  await button(page, 'Play episode 01 of Mushoku Tensei S2').click();
  await expect(button(page, 'Pause playback')).toBeVisible();
  await expect(button(page, 'Back to the details page for Mushoku Tensei S2')).toBeVisible();
});

test('start a library episode, change tracks, seek and return to the same details', async ({ page }) => {
  await startEpisode(page);
  await button(page, 'Pause playback').click();
  await expect(button(page, 'Play playback')).toBeVisible();
  await chooseTrack(page, 'Audio track', 'English');
  await chooseTrack(page, 'Subtitle track', 'Off');
  await button(page, 'Back 10 seconds').click();
  await expect(page.getByText('0:00', { exact: true })).toBeVisible();
  await button(page, 'Forward 10 seconds').click();
  await expect(page.getByText('0:10', { exact: true })).toBeVisible();
  await button(page, 'Back to the details page for Grand Blue S3').click();
  await expect(button(page, 'Timeline')).toBeVisible();
});

test('volume opens only on request, adjusts without seeking and closes on Escape or focus change', async ({ page }) => {
  await startEpisode(page);
  const sound = button(page, 'Volume');
  const level = page.getByRole('slider', { name: 'Volume', exact: true });
  await expect(level).toHaveCount(0);
  await sound.click();
  await expect(level).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowLeft');
  await expect(level).toHaveAttribute('aria-valuenow', '79');
  await page.keyboard.press('Escape');
  await expect(sound).toBeFocused();
  await sound.click();
  await button(page, 'Pause playback').focus();
  await expect(level).toHaveCount(0);
});

test('a single audio track needs no menu and moving focus dismisses subtitles', async ({ page }) => {
  await page.goto('/?audio=single');
  await startEpisode(page);
  await expect(page.getByLabel('Audio track', { exact: true })).toHaveCount(0);
  const sub = page.getByLabel('Subtitle track', { exact: true });
  await sub.click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await button(page, 'Playback speed 1×').focus();
  await expect(page.getByRole('option')).toHaveCount(0);
  await expect(sub).toHaveText('English • ASS');
});

async function queueNextEpisode(page: Page) {
  await startEpisode(page);
  await button(page, 'Back to the details page for Grand Blue S3').click();
  await button(page, 'Add to queue: episode 02').click();
  await expect(button(page, 'In queue: episode 02')).toBeDisabled();
  await view(page, 'Player');
}

test('removing an episode advances the queue and removing the last one clears the player', async ({ page }) => {
  await queueNextEpisode(page);
  const remove = button(page, 'Remove Grand Blue S3 from the player');
  await expect(remove).toHaveAttribute('title', 'Remove and play the next one');
  await remove.click();
  await expect(page.getByText('Episode 02', { exact: true })).toBeVisible();
  await button(page, 'Open queue').click();
  const last = button(page, 'Remove Grand Blue S3 · Episode 02 from the player');
  await expect(last).toHaveAttribute('title', 'Remove');
  await last.click();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Play a link')).toBeVisible();
  await expect(remove).toHaveCount(0);
});

test('mouse, keyboard and idle control visibility work together', async ({ page }) => {
  await startEpisode(page);
  await checkMuteShortcut(page);
  await button(page, 'Playback speed 1×').click();
  await expect(button(page, 'Playback speed 1.25×')).toBeVisible();
  await page.mouse.move(190, 350);
  const controls = page.locator('.player-chrome').filter({ has: button(page, 'Pause playback') });
  await expect(controls).toHaveCSS('opacity', '0', { timeout: 8000 });
  await page.mouse.move(220, 350);
  await expect(controls).toHaveCSS('opacity', '1');
});

async function checkMuteShortcut(page: Page) {
  await button(page, 'Volume').click();
  await button(page, 'Mute').click();
  const muted = button(page, 'Unmute');
  await expect(muted).toBeFocused();
  await page.keyboard.press('m');
  await expect(muted).toBeVisible();
  await muted.blur();
  await page.keyboard.press('m');
  await expect(button(page, 'Mute')).toBeVisible();
}
