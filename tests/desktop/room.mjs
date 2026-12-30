import { expect } from '@playwright/test';
import { button, seconds, tab, reveal } from './controls.mjs';

async function joinRoom(host, guest) {
  await reveal(host);
  await button(host, 'Invite friends').click();
  const code = await host.getByLabel('Invite code', { exact: true }).inputValue();
  await host.keyboard.press('Escape');
  await tab(guest, 'Player').click();
  await button(guest, 'Join a room').click();
  await guest.getByLabel('Join with a code').fill(code);
  await button(guest, 'Join').click();
  await button(host, 'Share episode').waitFor({ timeout: 30_000 });
  await reveal(host);
  await button(host, 'Share episode').click();
  await button(guest, 'Play playback').waitFor({ timeout: 30_000 });
}

async function comparePositions(host, guest) {
  const drift = async () => Math.abs(await seconds(host) - await seconds(guest));
  await expect.poll(drift, { timeout: 8000 }).toBeLessThan(1.0);
}

async function checkQueueAccess(host, guest) {
  const remove = page => page.getByRole('button', { name: /^Remove .+ from the player$/ });
  await reveal(host);
  await expect(remove(host)).toBeVisible();
  await reveal(guest);
  await expect(button(guest, 'Open queue')).toBeVisible();
  await expect(remove(guest)).toHaveCount(0);
}

async function checkPlayback(host, guest) {
  await expect(host.getByText('Ready', { exact: true })).toHaveCount(2, { timeout: 20_000 });
  await expect(guest.getByText('Ready', { exact: true })).toHaveCount(2, { timeout: 20_000 });
  const start = await seconds(host);
  await comparePositions(host, guest);
  await reveal(host);
  await button(host, 'Play playback').click();
  await expect.poll(() => seconds(guest)).toBeGreaterThan(start + 1);
  await button(host, 'Forward 10 seconds').click();
  await expect.poll(() => seconds(guest)).toBeGreaterThan(start + 9);
  await reveal(guest);
  await button(guest, 'Pause playback').click();
  await button(host, 'Play playback').waitFor();
  await comparePositions(host, guest);
}

async function checkPaused(host, guest) {
  await button(guest, 'Play playback').waitFor();
  await comparePositions(host, guest);
  const position = await seconds(guest);
  await guest.waitForTimeout(800);
  expect(Math.abs(await seconds(guest) - position)).toBeLessThan(0.5);
  await comparePositions(host, guest);
}

async function checkHostDeparture(host, guest) {
  await reveal(guest);
  await button(guest, 'Play playback').click();
  await button(host, 'Pause playback').waitFor();
  await reveal(host);
  await tab(host, 'Library').click();
  await button(guest, 'Play playback').waitFor();
  await tab(host, 'Player').click();
  await reveal(guest);
  await button(guest, 'Leave room').click();
  await reveal(host);
  await button(host, 'End room').click();
}

export async function checkRoom(host, guest) {
  await joinRoom(host, guest);
  await checkQueueAccess(host, guest);
  await checkPlayback(host, guest);
  await checkPaused(host, guest);
  await checkHostDeparture(host, guest);
  console.log('Passed same-machine room join, queue access, shared playback, seek, guest controls and host departure');
}
