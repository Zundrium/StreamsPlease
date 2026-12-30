import { expect } from '@playwright/test';
import { button, tab } from './controls.mjs';
import { withPlayer } from './instance.mjs';
import { checkNavigation } from './navigation.mjs';

const code = page => page.getByLabel('Pairing code', { exact: true });
const linked = page => page.getByRole('list', { name: 'Linked devices' });

async function compare(sender, receiver, label) {
  const match = button(sender, 'Connect to ' + label);
  await match.click({ timeout: 25_000 });
  await expect(code(sender)).toHaveText(/^\d{3} \d{3}$/, { timeout: 10_000 });
  await expect(code(receiver)).toHaveText(await code(sender).innerText());
}

async function linkProfiles(host, guest) {
  await button(host, 'My devices').click();
  await button(guest, 'My devices').click();
  await button(host, 'Add a device').click();
  const name = await host.getByText(/^Visible as Windows PC · /).innerText();
  await button(guest, 'Find nearby').click();
  await compare(guest, host, name.slice('Visible as '.length));
  await button(guest, 'Codes match').click();
  await expect(linked(guest)).toHaveCount(0);
  await button(host, 'Decline').click();
  await expect(code(guest)).toHaveCount(0);
  await expect(linked(host)).toHaveCount(0);
  await compare(guest, host, name.slice('Visible as '.length));
}

async function confirmProfiles(host, guest) {
  await button(host, 'Codes match').click();
  await expect(linked(host)).toHaveCount(0);
  await button(guest, 'Codes match').click();
  for (const page of [guest, host]) {
    await expect(linked(page)).toBeVisible({ timeout: 30_000 });
    await expect(linked(page)).toContainText('Synced', { timeout: 30_000 });
    await expect(linked(page)).toContainText('Online', { timeout: 15_000 });
  }
  await disconnect(guest);
  await button(host, 'Sync now').click();
  await expect(linked(host)).toContainText('Offline', { timeout: 30_000 });
  await disconnect(host);
  console.log('Passed native discovery, matching numbers, refusal, retry, sync, online and offline status, and disconnect');
}

async function disconnect(page) {
  await button(page, 'Disconnect').click();
  await button(page, 'Confirm disconnect').click();
  await expect(button(page, 'Find nearby')).toBeEnabled();
  await button(page, 'Close').click();
  await expect(button(page, 'My devices')).toBeVisible();
}

async function checkTv(host, guest) {
  const name = await guest.getByText(/^Android TV · /).innerText();
  await tab(host, 'Player').click();
  await button(host, 'Watch on TV').click();
  await expect(button(host, 'Scan QR code')).toHaveCount(0);
  await compare(host, guest, name);
  await guest.keyboard.press('Enter');
  await expect(guest.getByText('Waiting for confirmation…')).toBeVisible();
  await button(host, 'Codes match').click();
  await expect(guest.getByText('You’re in the room')).toBeVisible({ timeout: 30_000 });
  await expect(host.getByRole('main', { name: 'TV remote' })).toBeVisible();
  await expect(button(host, 'Choose a video')).toBeVisible();
  await checkNavigation(host);
  console.log('Passed TV discovery, confirmation on the TV, native room join and host remote');
}

async function asTv(host, guest, origin) {
  const body = '<!doctype html><body><script type="module" src="/tests/desktop/tv.mjs"></script>';
  const url = origin + '/tests/desktop/tv.html';
  await guest.route(url, route => route.fulfill({ contentType: 'text/html', body }));
  try {
    await guest.goto(url);
    await checkTv(host, guest);
    await guest.keyboard.press('Escape');
    await expect(guest.getByText(/^Android TV · /)).toBeVisible();
  } finally {
    await guest.goto(origin);
    await tab(guest, 'Player').waitFor();
  }
}

async function closeDialogs(...pages) {
  for (const page of pages) {
    if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
  }
}

export function checkNearby(run) {
  return withPlayer(run, 'host', async host => {
    await checkNavigation(host.page);
    await withPlayer(run, 'guest', async guest => {
      try {
        await linkProfiles(host.page, guest.page);
        await confirmProfiles(host.page, guest.page);
        await asTv(host.page, guest.page, run.origin);
      } finally {
        await closeDialogs(guest.page, host.page);
      }
    });
  });
}
