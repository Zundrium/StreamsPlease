import { cpus } from 'node:os';
import { expect, test, type Browser } from '@playwright/test';
import type { Samples } from './report.ts';
import { cpu, CPU_SLOWDOWN, drawPoster, LIBRARY_SIZE, openSession, VIEWPORT, type Cpu, type Session } from './session.ts';
import { newReportFile, saveReport } from './store.ts';

const RUNS = 5;
const CYCLE_MS = 2_160;
const VISIBLE_WINDOW_MS = CYCLE_MS * 2;
const LONG_WINDOW_MS = CYCLE_MS * 6;
const LIBRARY_SETTLE_MS = 8_000;
const PLAYING = '.video-surface.live [aria-label="Pause playback"]';
const DETAILS = '[data-content-state="media-enabled"]';
const SCREENS = ['Search', 'Discovery', 'AniList', 'Player', 'Account settings', 'Library'];
const WALK = 'DDRRRDDLLDDRRUULLDDDRRUUUULL';
const ARROWS: Record<string, string> = { D: 'ArrowDown', U: 'ArrowUp', L: 'ArrowLeft', R: 'ArrowRight' };
const NOTES = [
  'The preview clock ticks every 250 ms, like the native Android position events on a TV.',
  'Playback samples span whole 2.16 second preview status cycles, because the buffer bar moves once per cycle. A sample with visible controls joins three windows, since the controls hide after five seconds.',
  'The idle floor is the settled library without playback.',
  'Preview commands wait 80 ms and opening a torrent waits 650 ms. Elapsed times include these fixed waits. Main-thread times do not.',
  'The benchmark covers the web interface in Edge. It does not measure video decoding, GPU compositing, native IPC or the WebView of the TV.',
  'JavaScript totals include the preview fixtures, which a TV does not load.',
  'Settled is the last paint before 500 ms without DOM changes or long tasks. CSS transitions after it are not included.',
  'Opening details is settled after the episodes and images are shown, not while the loading page is shown.',
  'Focus times include only key presses that moved focus. Presses that scrolled or reached an edge are listed separately.'
];

const samples: Samples = {};
let poster = '';

function record(name: string, unit: string, value: number) {
  (samples[name] ??= { unit, values: [] }).values.push(value);
}

async function repeat(browser: Browser, baseURL: string | undefined, run: (session: Session) => Promise<void>) {
  for (let count = 0; count < RUNS; count++) {
    const session = await openSession(browser, baseURL!, poster);
    await session.page.evaluate(() => window.probe.appeared().then(() => window.probe.idle()));
    await run(session);
    await session.close();
  }
}

async function react(session: Session, name: string, key: string, target = '') {
  const { page } = session;
  await page.evaluate(shown => window.probe.idle().then(() => window.probe.arm(shown)), target);
  const before = await cpu(session);
  await page.keyboard.press(key);
  const { response, settled, longTasks } = await page.evaluate(() => window.probe.settled());
  record(`${name}: first paint`, 'ms', response);
  record(`${name}: settled paint`, 'ms', settled);
  record(`${name}: long tasks`, 'ms', longTasks);
  record(`${name}: main thread`, 'ms', (await cpu(session)).task - before.task);
}

async function press({ page }: Session, key: string) {
  await page.evaluate(() => window.probe.arm());
  await page.keyboard.press(key);
  return page.evaluate(async () => ({ time: await window.probe.response(), moved: window.probe.moved }));
}

function calibrate() {
  const start = performance.now();
  let total = 0;
  for (let index = 0; index < 20_000_000; index++) total += index % 7;
  return total ? performance.now() - start : 0;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  newReportFile(process.env.MEASURE_LABEL ?? '');
  poster = await drawPoster(browser);
});

test('startup', async ({ browser, baseURL }) => {
  await repeat(browser, baseURL, async session => {
    const { shown } = await session.page.evaluate(() => window.probe.appeared());
    const { settled, longTasks } = await session.page.evaluate(() => window.probe.settled());
    const { task, script } = await cpu(session);
    record('startup: usable library', 'ms', shown);
    record('startup: settled paint', 'ms', settled);
    record('startup: long tasks', 'ms', longTasks);
    record('startup: main thread', 'ms', task);
    record('startup: script evaluation', 'ms', script);
    record('startup: JavaScript transferred, gzip', 'KiB', await session.page.evaluate(scriptSize, 'transferSize' as const));
    record('startup: JavaScript evaluated', 'KiB', await session.page.evaluate(scriptSize, 'decodedBodySize' as const));
    record('calibration loop', 'ms', await session.page.evaluate(calibrate));
  });
});

function scriptSize(kind: 'transferSize' | 'decodedBodySize') {
  return performance.getEntriesByType('resource').filter(({ name }) => new URL(name).pathname.endsWith('.js'))
    .reduce((total, entry) => total + (entry as PerformanceResourceTiming)[kind], 0) / 1024;
}

async function visitScreens(session: Session, visit: string) {
  for (const name of SCREENS) {
    const label = { AniList: 'schedule', 'Account settings': 'settings' }[name] ?? name.toLowerCase();
    await session.page.locator(`.app-bar [aria-label="${name}"]`).focus();
    await react(session, `open ${label}, ${visit}`, 'Enter');
  }
}

test('screens', async ({ browser, baseURL }) => {
  await repeat(browser, baseURL, async session => {
    await visitScreens(session, 'first visit');
    await visitScreens(session, 'next visit');
  });
});

test('details', async ({ browser, baseURL }) => {
  await repeat(browser, baseURL, async session => {
    await session.page.getByRole('button', { name: 'Open Grand Blue S3', exact: true }).focus();
    await react(session, 'open details', 'Enter', DETAILS);
    await react(session, 'back from details', 'Escape');
  });
});

async function walk(session: Session, screen: string) {
  await session.page.evaluate(() => window.probe.idle());
  for (const step of WALK) {
    const { time, moved } = await press(session, ARROWS[step]);
    record(`remote in ${screen}: ${moved ? 'key to focus' : 'key without focus change'}`, 'ms', time);
    await session.page.waitForTimeout(100);
  }
}

test('remote', async ({ browser, baseURL }) => {
  await repeat(browser, baseURL, async session => {
    await walk(session, 'library');
    await session.page.locator('.app-bar [aria-label="AniList"]').focus();
    await session.page.keyboard.press('Enter');
    await session.page.locator('.section-page .card-open-button').first().waitFor();
    await walk(session, 'schedule');
  });
});

type Usage = Cpu & { mutations: number };

function takeMutations() {
  const { mutations } = window.probe;
  window.probe.observe(true);
  return mutations;
}

async function useWindow(session: Session, duration: number, observe: boolean): Promise<Usage> {
  const { page } = session;
  await page.evaluate(active => window.probe.observe(active), observe);
  const before = await cpu(session);
  await page.waitForTimeout(duration);
  const after = await cpu(session);
  const mutations = await page.evaluate(takeMutations);
  const { task, script, layout, style, at } = before;
  return {
    task: after.task - task, script: after.script - script, layout: after.layout - layout,
    style: after.style - style, at: after.at - at, mutations
  };
}

function recordWindows(state: string, windows: Usage[], keys: readonly (keyof Usage)[]) {
  const total = (key: keyof Usage) => windows.reduce((sum, usage) => sum + usage[key], 0);
  for (const key of keys) {
    const [name, unit] = key === 'mutations' ? ['DOM mutations', '/s'] : [key, 'ms/s'];
    record(`${state}: ${name}`, unit, total(key) / total('at'));
  }
}

const CPU_KEYS = ['task', 'script', 'layout', 'style'] as const;

async function revealedWindow(session: Session, observe: boolean) {
  await session.page.keyboard.press('ArrowDown');
  await session.page.waitForTimeout(400);
  await expectControls(session, true);
  return useWindow(session, VISIBLE_WINDOW_MS, observe);
}

async function expectControls({ page }: Session, visible: boolean) {
  const shown = await page.locator('.player-transport.opacity-100').count() === 1;
  if (shown !== visible) throw new Error(`The player controls are not ${visible ? 'visible' : 'hidden'}.`);
}

async function visiblePlayback(session: Session) {
  const windows: Usage[] = [];
  for (let count = 0; count < 3; count++) windows.push(await revealedWindow(session, false));
  recordWindows('playing, controls visible', windows, CPU_KEYS);
  recordWindows('playing, controls visible', [await revealedWindow(session, true)], ['mutations']);
}

async function startPlayer(session: Session, name: string) {
  const { page } = session;
  await page.evaluate(target => window.probe.arm(target), PLAYING);
  const before = await cpu(session);
  await page.keyboard.press('Enter');
  const { shown, longTasks } = await page.evaluate(() => window.probe.appeared());
  record(`${name}: playing, with simulated waits`, 'ms', shown);
  record(`${name}: long tasks`, 'ms', longTasks);
  record(`${name}: main thread`, 'ms', (await cpu(session)).task - before.task);
}

async function openEpisode(session: Session) {
  const { page } = session;
  await page.getByRole('button', { name: 'Open Grand Blue S3', exact: true }).focus();
  await page.keyboard.press('Enter');
  const play = page.locator(DETAILS).getByRole('button', { name: /^Play episode 01 of Grand Blue/ });
  await play.focus();
  await expect(play).toBeFocused();
  await page.evaluate(() => window.probe.idle());
  await startPlayer(session, 'open episode');
}

test('playback', async ({ browser, baseURL }) => {
  await repeat(browser, baseURL, async session => {
    await session.page.waitForTimeout(LIBRARY_SETTLE_MS);
    recordWindows('idle floor', [await useWindow(session, VISIBLE_WINDOW_MS, false)], CPU_KEYS);
    await openEpisode(session);
    await session.page.waitForTimeout(1_000);
    await visiblePlayback(session);
    await session.page.keyboard.press('Escape');
    await hiddenPlayback(session);
    await controlPlayer(session);
  });
});

async function hiddenPlayback(session: Session) {
  await session.page.waitForTimeout(700);
  await expectControls(session, false);
  recordWindows('playing, controls hidden', [await useWindow(session, LONG_WINDOW_MS, false)], CPU_KEYS);
  recordWindows('playing, controls hidden', [await useWindow(session, LONG_WINDOW_MS / 2, true)], ['mutations']);
  await expectControls(session, false);
}

async function controlPlayer(session: Session) {
  const { page } = session;
  record('seek 10 seconds: key to paint', 'ms', (await press(session, 'ArrowRight')).time);
  await page.getByLabel('Audio track', { exact: true }).focus();
  record('open track menu: key to paint', 'ms', (await press(session, 'Enter')).time);
  await page.getByRole('option', { name: 'English', exact: true }).waitFor();
  await page.keyboard.press('ArrowDown');
  record('change track: key to paint', 'ms', (await press(session, 'Enter')).time);
  await playNext(session);
}

async function playNext(session: Session) {
  const { page } = session;
  const box = (await page.locator('[data-remote-seek]').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.95, box.y + box.height / 2);
  const next = page.locator('.next-episode-prompt button').first();
  await next.focus();
  await startPlayer(session, 'next episode');
}

test('write the report', async ({ browser }) => {
  saveReport(process.env.MEASURE_LABEL!, {
    kind: 'browser', samples, notes: NOTES,
    environment: {
      browser: browser.version(), processor: cpus()[0].model, node: process.version, viewport: VIEWPORT,
      cpuSlowdown: CPU_SLOWDOWN, runs: RUNS, libraryEntries: LIBRARY_SIZE
    }
  });
});
