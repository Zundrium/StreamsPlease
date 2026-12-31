import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

export const button = (page, name) => page.getByRole('button', { name, exact: true });
export const tab = (page, name) => page.getByRole('tab', { name, exact: true });

export async function reveal(page) {
  await page.mouse.move(440, 335);
  await page.mouse.move(490, 355);
}

export async function seconds(page) {
  await reveal(page);
  const slider = page.getByRole('slider', { name: 'Playback position', exact: true });
  const position = await slider.getAttribute('aria-valuenow');
  assert.ok(position !== null);
  return Number(position) * 120 / 100;
}

async function checkNativeStartup(page) {
  const preview = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(resource => resource.name)
    .filter(url => url.includes('/backend/preview/')));
  assert.deepEqual(preview, []);
}

export async function checkFixture({ page, profile }, fixture) {
  const runtime = await page.evaluate(async () => {
    const { callBackend } = await import('/src/lib/backend/invoke.ts');
    return callBackend('runtime_info');
  });
  assert.equal(runtime.mpvAvailable, true);
  assert.ok(runtime.downloadDir.startsWith(profile + '\\'));
  await checkNativeStartup(page);
  const headers = { Range: `bytes=${fixture.bytes.length - 32}-` };
  const url = `http://127.0.0.1:${runtime.streamPort}/torrents/0/stream/0`;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 206);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture.bytes.subarray(-32));
}

async function open(page, magnet) {
  await tab(page, 'Player').click();
  await button(page, 'Play a link').click();
  const input = page.getByLabel('Play a torrent link');
  await input.fill(magnet);
  await page.locator('form').filter({ has: input }).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByLabel('Audio track', { exact: true })).toHaveText('Japanese', { timeout: 30_000 });
  await expect.poll(() => seconds(page), { timeout: 12_000 }).toBeGreaterThan(0);
  await reveal(page);
  await button(page, 'Pause playback').click();
  await expect(button(page, 'Play playback')).toBeVisible();
}

async function choose(page, kind, name) {
  const trigger = page.getByLabel(`${kind} track`, { exact: true });
  await trigger.click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(trigger).toHaveText(name);
}

async function changeTracks(page) {
  await choose(page, 'Audio', 'English');
  await choose(page, 'Subtitle', 'Off');
  await expect(page.getByLabel('Audio track', { exact: true })).toHaveText('English');
  await choose(page, 'Subtitle', 'Captions');
  await choose(page, 'Audio', 'Japanese');
  await expect(page.getByLabel('Subtitle track', { exact: true })).toHaveText('Captions');
}

async function checkSeek(page) {
  const start = await seconds(page);
  await button(page, 'Forward 10 seconds').click();
  await expect.poll(() => seconds(page)).toBeGreaterThan(start + 8);
  await button(page, 'Back 10 seconds').click();
  await expect.poll(() => seconds(page)).toBeLessThan(start + 2);
  await button(page, 'Forward 10 seconds').click();
  await expect.poll(() => seconds(page)).toBeGreaterThan(start + 8);
}

async function checkWindow(page) {
  const size = () => page.evaluate(() => [innerWidth, innerHeight]);
  const before = await size();
  await button(page, 'Full screen').click();
  await button(page, 'Exit full screen').waitFor();
  await expect.poll(size).not.toEqual(before);
  await page.keyboard.press('Escape');
  await button(page, 'Full screen').waitFor();
  await expect.poll(size).toEqual(before);
}

export async function checkControls(page, magnet) {
  await open(page, magnet);
  await changeTracks(page);
  await checkSeek(page);
  await button(page, 'Playback speed 1×').click();
  await expect(button(page, 'Playback speed 1.25×')).toBeVisible();
  await button(page, 'Mute').click();
  await button(page, 'Unmute').click();
  await checkWindow(page);
  console.log('Passed native range streaming, playback, track changes, seeking, speed, mute and fullscreen');
}

export async function checkRemoval(page) {
  await reveal(page);
  const remove = page.getByRole('button', { name: /^Remove .+ from the player$/ });
  await remove.click();
  await expect(button(page, 'Play a link')).toBeVisible();
  await expect(remove).toHaveCount(0);
  console.log('Passed removal of the final episode and return to the empty player');
}
