import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { installFixture } from './fixture.mjs';

const cli = resolve('node_modules/@tauri-apps/cli/tauri.js');

function launch(config, webview, guest) {
  const env = {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: webview,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=0'
  };
  if (guest) env.CARGO_TARGET_DIR = resolve('artifacts/desktop-target');
  return spawn(process.execPath, [cli, 'dev', '--no-watch', '--config', config], { env, stdio: 'inherit' });
}

async function waitForWebView(webview, child) {
  const file = join(webview, 'EBWebView', 'DevToolsActivePort');
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode) throw new Error('Tauri closed before the test could start');
    if (existsSync(file)) {
      const port = Number(readFileSync(file, 'utf8').split('\n')[0]);
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
    }
    await delay(250);
  }
  throw new Error('Timed out waiting for the test WebView');
}

async function findPage(browser, origin) {
  const pages = () => browser.contexts().flatMap(context => context.pages());
  const find = () => pages().find(page => page.url().startsWith(`${origin}/`));
  await expect.poll(find, { timeout: 30_000 }).toBeTruthy();
  const page = find();
  page.setDefaultTimeout(15_000);
  await page.getByRole('tab', { name: 'Player', exact: true }).waitFor({ timeout: 60_000 });
  return page;
}

export function removeTestData(folder) {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}

function running(child) {
  return child && child.exitCode === null && !child.signalCode;
}

async function closeWindow(page) {
  if (!page || page.isClosed()) return;
  await page.mouse.move(456, 372);
  const close = page.getByRole('button', { name: 'Close window', exact: true });
  await close.click({ noWaitAfter: true, timeout: 4000 });
}

async function shutdown({ child, browser, page }) {
  await closeWindow(page).catch(() => undefined);
  await browser?.close();
  if (!child) return;
  for (let tries = 0; running(child) && tries < 40; ++tries) await delay(250);
  if (running(child)) {
    execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    throw new Error('The isolated Tauri test process did not close normally');
  }
  if (child.exitCode !== 0) throw new Error(`The Tauri test exited with code ${child.exitCode}`);
}

async function start(instance, run, label) {
  const { folder, origin, fixture } = run;
  const webview = join(folder, `${label}-webview`);
  const config = join(folder, `${label}.json`);
  const build = { beforeDevCommand: null, devUrl: origin };
  writeFileSync(config, JSON.stringify({ identifier: instance.identifier, build }));
  installFixture(instance.profile, fixture);
  instance.child = launch(config, webview, label === 'guest');
  const port = await waitForWebView(webview, instance.child);
  instance.browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10_000 });
  instance.page = await findPage(instance.browser, origin);
}

export async function withPlayer(run, label, check) {
  const identifier = `app.streamsplease.verify.${label}-${randomUUID()}`;
  const instance = { identifier, profile: join(process.env.LOCALAPPDATA, identifier) };
  mkdirSync(instance.profile);
  try {
    await start(instance, run, label);
    await check(instance);
  } finally {
    try {
      await shutdown(instance);
    } finally {
      removeTestData(instance.profile);
    }
  }
}
