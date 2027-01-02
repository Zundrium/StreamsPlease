import type { Locator, Page } from '@playwright/test';
import { button, expect, test } from './preview';

const focused = (page: Page) => page.locator(':focus');
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key);
}

async function openTv(page: Page, scenario = '') {
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?tv' + scenario);
  await expect(tab(page, 'Library')).toBeFocused();
}

async function pressUntil(page: Page, key: string, name: string | RegExp, limit = 25) {
  const target = page.locator(':focus').and(page.getByRole('button', { name }).or(page.getByRole('tab', { name })));
  for (let step = 0; step < limit && !await target.count(); step++) await page.keyboard.press(key);
  await expect(target).toBeInViewport({ ratio: 1 });
}

async function openDetails(page: Page) {
  await openTv(page);
  await pressUntil(page, 'ArrowRight', 'Search');
  await press(page, 'Enter', 'ArrowDown');
  await expect(page.getByLabel('Search anime', { exact: true })).toBeFocused();
  await press(page, 'Enter');
  await page.keyboard.type('Grand Blue');
  await press(page, 'Enter');
  await expect(button(page, 'Open Grand Blue S3')).toBeVisible();
  await pressUntil(page, 'ArrowDown', 'Open Grand Blue S3');
  await press(page, 'Enter');
  await expect(button(page, 'Add to library')).toBeVisible();
}

async function playEpisode(page: Page) {
  await openDetails(page);
  await expect(button(page, 'Play episode 01 of Grand Blue S3')).toBeFocused();
  await press(page, 'Enter');
  await expect(button(page, 'Pause playback')).toBeVisible();
  await expect(focused(page)).toHaveCount(0);
}

test('the app opens on a TV and the D-pad reaches every main tab without opening it', async ({ page }) => {
  await openTv(page);
  await expect(tab(page, 'Library')).toHaveCSS('outline-style', 'solid');
  await press(page, 'ArrowLeft');
  await expect(tab(page, 'Player')).toBeFocused();
  for (const name of ['Library', 'Search', 'Discovery', 'AniList']) {
    await press(page, 'ArrowRight');
    await expect(tab(page, name)).toBeFocused();
  }
  await expect(tab(page, 'Library')).toHaveAttribute('aria-selected', 'true');
  await press(page, 'Enter');
  await expect(tab(page, 'AniList')).toHaveAttribute('aria-selected', 'true');
  await press(page, 'Escape');
  await expect(tab(page, 'Library')).toHaveAttribute('aria-selected', 'true');
});

test('the controls keep a safe margin at both TV sizes', async ({ page }) => {
  await openTv(page);
  for (const [width, height] of [[960, 540], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    const settings = await button(page, 'Account settings').boundingBox();
    expect(width - settings!.x - settings!.width).toBeGreaterThanOrEqual(width * 0.04);
    expect(settings!.y).toBeGreaterThanOrEqual(height * 0.025);
  }
});

async function expectFocusInside(page: Page, dialog: Locator) {
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
    await press(page, key);
    await expect(dialog.locator(':focus')).toHaveCount(1);
  }
}

test('a dialog keeps focus until Back returns to the button that opened it', async ({ page }) => {
  await openTv(page);
  await pressUntil(page, 'ArrowRight', 'My devices');
  await press(page, 'Enter');
  const dialog = page.getByRole('dialog', { name: 'My devices' });
  await expect(dialog).toBeVisible();
  await expectFocusInside(page, dialog);
  await expect(dialog.getByRole('button', { name: 'Scan QR code' })).toHaveCount(0);
  await press(page, 'Escape');
  await expect(dialog).toHaveCount(0);
  await expect(button(page, 'My devices')).toBeFocused();
});

async function openPlaybackSettings(page: Page) {
  await openTv(page);
  await pressUntil(page, 'ArrowRight', 'Account settings');
  await press(page, 'Enter', 'ArrowDown');
  await pressUntil(page, 'ArrowLeft', 'Account');
  await pressUntil(page, 'ArrowDown', 'Playback');
  await press(page, 'Enter', 'ArrowRight');
}

test('settings only change with OK and every category can be left again', async ({ page }) => {
  await openPlaybackSettings(page);
  const quality = page.getByRole('radiogroup', { name: 'Preferred quality', exact: true });
  await expect(quality.getByRole('radio', { name: /1080p/ })).toBeFocused();
  await press(page, 'ArrowUp');
  await expect(quality.getByRole('radio', { name: /720p/ })).toBeFocused();
  await expect(quality.getByRole('radio', { name: /1080p/ })).toBeChecked();
  await press(page, 'Enter');
  await expect(quality.getByRole('radio', { name: /720p/ })).toBeChecked();
  await press(page, 'ArrowLeft');
  await expect(tab(page, 'Playback')).toBeFocused();
});

test('the TV remote reaches and toggles the HDR setting', async ({ page }) => {
  await openPlaybackSettings(page);
  const toggle = page.getByRole('switch', { name: 'Prefer HDR on this device' });
  await press(page, 'ArrowDown');
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await expect(toggle).toBeChecked();
  await press(page, 'Enter');
  await expect(toggle).not.toBeChecked();
});

test('text fields open with OK and release the D-pad', async ({ page }) => {
  await openTv(page);
  await pressUntil(page, 'ArrowRight', 'Search');
  await press(page, 'Enter', 'ArrowDown');
  const field = page.getByLabel('Search anime', { exact: true });
  await expect(field).toHaveAttribute('inputmode', 'none');
  await press(page, 'Enter');
  await expect(field).not.toHaveAttribute('inputmode', 'none');
  await page.keyboard.type('Grand');
  await press(page, 'ArrowLeft');
  await expect(field).toBeFocused();
  await press(page, 'ArrowUp');
  await expect(tab(page, 'Search')).toBeFocused();
});

test('details open from search, scroll to the episodes and return to the same poster', async ({ page }) => {
  await openDetails(page);
  await pressUntil(page, 'ArrowDown', /episode 01/);
  await pressUntil(page, 'ArrowUp', 'Back');
  await press(page, 'Escape');
  await expect(button(page, 'Open Grand Blue S3')).toBeFocused();
});

test('Play on a TV library poster starts the next episode without navigating into details', async ({ page }) => {
  await openDetails(page);
  await button(page, 'Add to library').click();
  await tab(page, 'Library').click();
  const poster = button(page, 'Open Grand Blue S3');
  await poster.focus();
  await expect(page.locator('.poster-card [data-series-action]')).toHaveCount(0);
  await press(page, 'MediaPlayPause');
  await expect(button(page, 'Pause playback')).toBeVisible();
});

async function addSource(page: Page) {
  await openTv(page, '&providers=none');
  await pressUntil(page, 'ArrowDown', 'Add provider configuration');
  await press(page, 'Enter');
  await expect(page.getByLabel('Configuration URL')).toBeFocused();
  await press(page, 'Enter');
  await page.keyboard.type('https://example.com/key/providers.json');
  await press(page, 'Enter');
  await expect(button(page, 'Refresh')).toBeFocused();
}

test('a source can be added and removed with the D-pad', async ({ page }) => {
  await addSource(page);
  await pressUntil(page, 'ArrowDown', 'Move Example Archive down');
  await pressUntil(page, 'ArrowUp', /^(Refresh|Change URL|Remove)$/);
  await pressUntil(page, 'ArrowRight', 'Remove');
  await press(page, 'Enter');
  await expect(button(page, 'Cancel')).toBeFocused();
  await press(page, 'Escape');
  await expect(button(page, 'Remove')).toBeFocused();
  await press(page, 'Enter', 'ArrowRight', 'Enter');
  await expect(page.getByLabel('Configuration URL')).toBeFocused();
});

async function openAndCloseQueue(page: Page) {
  await pressUntil(page, 'ArrowRight', 'Open queue');
  await press(page, 'Enter');
  await expect(page.getByRole('dialog', { name: 'Up next' })).toBeVisible();
  await press(page, 'Escape');
  await expect(button(page, 'Open queue')).toBeFocused();
}

test('solo playback on a large TV keeps the queue and room available on demand', async ({ page }) => {
  await playEpisode(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await press(page, 'ArrowDown');
  await expect(page.getByRole('region', { name: 'Queue', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Room', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Room(,|$)/ })).toBeVisible();
  await openAndCloseQueue(page);
});

test('the player pauses, seeks and shares its controls with the D-pad', async ({ page }) => {
  await playEpisode(page);
  await press(page, 'Enter');
  await expect(button(page, 'Play playback')).toBeVisible();
  await press(page, 'ArrowRight', 'ArrowRight', 'ArrowLeft');
  await expect(page.getByText('0:10', { exact: true })).toBeVisible();
  await press(page, 'ArrowDown');
  await expect(button(page, 'Play playback')).toBeFocused();
  await openAndCloseQueue(page);
  await press(page, 'Escape');
  await expect(button(page, 'Remove from library')).toBeVisible();
});

async function openAndCloseAudioTracks(page: Page) {
  await pressUntil(page, 'ArrowRight', 'Audio track');
  await press(page, 'Enter', 'ArrowDown');
  await expect(page.getByRole('option').first()).toBeVisible();
  await press(page, 'Escape');
  await expect(page.getByRole('option')).toHaveCount(0);
}

test('track menus and the timeline work from the remote and Back hides the controls first', async ({ page }) => {
  await playEpisode(page);
  await press(page, 'ArrowDown');
  await openAndCloseAudioTracks(page);
  await press(page, 'ArrowUp');
  await expect(page.getByRole('slider', { name: 'Playback position' })).toBeFocused();
  await press(page, 'ArrowRight');
  await expect(page.getByText(/^0:1\d$/)).toBeVisible();
  await press(page, 'Escape');
  await expect(focused(page)).toHaveCount(0);
  await press(page, 'Escape');
  await expect(button(page, 'Remove from library')).toBeVisible();
});

test('the remote adjusts volume immediately after OK and closes only the slider with Back', async ({ page }) => {
  await playWithControls(page);
  await press(page, 'ArrowRight', 'ArrowRight');
  await expect(button(page, 'Volume')).toBeFocused();
  const slider = page.getByRole('slider', { name: 'Volume', exact: true });
  await expect(slider).toHaveCount(0);
  await press(page, 'Enter');
  await expect(slider).toBeFocused();
  await press(page, 'ArrowLeft');
  await expect(slider).toHaveAttribute('aria-valuenow', '75');
  await press(page, 'Escape');
  await expect(slider).toHaveCount(0);
  await expect(button(page, 'Volume')).toBeFocused();
});

test('moving sideways from subtitles dismisses the menu and lets the remote select another audio track', async ({ page }) => {
  await playWithControls(page);
  await pressUntil(page, 'ArrowRight', 'Subtitle track');
  await press(page, 'Enter');
  await expect(page.getByRole('option').first()).toBeVisible();
  await press(page, 'ArrowLeft');
  const audio = page.getByLabel('Audio track', { exact: true });
  await expect(audio).toBeFocused();
  await expect(page.getByRole('option')).toHaveCount(0);
  await press(page, 'Enter', 'ArrowDown', 'Enter');
  await expect(audio).toHaveText('English');
  await expect(page.getByLabel('Subtitle track', { exact: true })).toHaveText('English • ASS');
});

test('the D-pad reaches the controls of the empty player', async ({ page }) => {
  await openTv(page);
  await press(page, 'ArrowLeft', 'Enter');
  await expect(tab(page, 'Player')).toHaveAttribute('aria-selected', 'true');
  await press(page, 'ArrowDown');
  await expect(focused(page)).toHaveCount(1);
});

async function playWithControls(page: Page) {
  await playEpisode(page);
  await press(page, 'ArrowDown');
  await expect(button(page, 'Pause playback')).toBeFocused();
}

function seconds(clock: string) {
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

function watchPage(duration: number) {
  return new Promise<{ changes: number; clocks: string[] }>(resolve => {
    const clocks: string[] = [];
    let changes = 0;
    const clock = document.querySelector('[data-remote-seek]')!.previousElementSibling!;
    const observer = new MutationObserver(records => {
      changes += records.length;
      if (records.some(({ target }) => clock.contains(target))) clocks.push(clock.textContent!);
    });
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    setTimeout(() => resolve({ changes, clocks }), duration);
  });
}

test('the playback clock changes once per displayed second', async ({ page }) => {
  await playWithControls(page);
  const { clocks } = await page.evaluate(watchPage, 3_500);
  expect(clocks.length).toBeGreaterThanOrEqual(3);
  expect(clocks.length).toBeLessThanOrEqual(4);
  expect(new Set(clocks).size).toBe(clocks.length);
});

function revealedValues() {
  const transport = document.querySelector('.player-transport')!;
  const slider = transport.querySelector('[aria-label="Playback position"][role="slider"]')!;
  return new Promise<{ clock: string; percent: number }>(resolve => {
    new MutationObserver(() => {
      if (!transport.classList.contains('opacity-100')) return;
      const clock = transport.querySelector('[data-remote-seek]')!.previousElementSibling!.textContent!;
      resolve({ clock, percent: Number(slider.getAttribute('aria-valuenow')) });
    }).observe(transport, { attributes: true });
  });
}

test('hidden controls leave the page alone and return with the current position', async ({ page }) => {
  await playWithControls(page);
  const clock = page.locator('.player-transport span').first();
  await press(page, 'Escape');
  await expect(page.locator('.player-transport')).toHaveCSS('opacity', '0');
  const before = seconds((await clock.textContent())!);
  expect((await page.evaluate(watchPage, 4_000)).changes).toBe(0);
  const revealed = page.evaluate(revealedValues);
  await press(page, 'ArrowDown');
  const { clock: shown, percent } = await revealed;
  expect(seconds(shown)).toBeGreaterThanOrEqual(before + 4);
  expect(Math.abs(percent / 100 * 888 - seconds(shown))).toBeLessThan(1.5);
});
