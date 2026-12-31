import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import type { Browser, CDPSession, Page } from '@playwright/test';
import { mockIndex, previewCover, previewId } from '$lib/backend/preview/catalog-fixtures';
import type { LibraryEntry } from '$lib/library/types';

export const CPU_SLOWDOWN = 6;
export const VIEWPORT = { width: 1920, height: 1080 };
export const LIBRARY_SIZE = 60;

const probe = stripTypeScriptTypes(readFileSync(join(import.meta.dirname, 'probe.ts'), 'utf8'));
const DATE = '2026-07-01T00:00:00.000Z';

export type Session = { page: Page; cdp: CDPSession; close: () => Promise<void> };
export type Cpu = { task: number; script: number; layout: number; style: number; at: number };

function libraryEntry(index: number): LibraryEntry {
  const show = mockIndex.shows[index] ?? { title: `library show ${index}`, page: `library-show-${index}` };
  const episodes = ['01', '02', '03'];
  return {
    anilistId: previewId(show.page), slug: show.page, title: show.title,
    imageUrl: previewCover(show.page) ?? `https://example.com/covers/library-${index}.jpg`,
    following: true, status: 'RELEASING', episodeCount: 12,
    availableEpisodes: episodes, watchedEpisodes: episodes.slice(0, index % 4),
    resumePoint: index === 5 ? { episode: '02', position: 300, duration: 888, updatedAt: DATE } : undefined,
    addedAt: DATE, updatedAt: DATE
  };
}

export async function drawPoster(browser: Browser): Promise<string> {
  const page = await browser.newPage({ viewport: { width: 460, height: 650 } });
  await page.setContent(`<body style="margin:0;height:100vh;background:
    repeating-conic-gradient(#0008 0 8deg,#fff3 0 16deg),linear-gradient(140deg,#d64,#46b 60%,#2a6)">`);
  const poster = await page.screenshot({ type: 'jpeg', quality: 85 });
  await page.close();
  return poster.toString('base64');
}

async function serveImages(cdp: CDPSession, body: string) {
  cdp.on('Fetch.requestPaused', ({ requestId, resourceType }) => {
    const answer = resourceType === 'Image'
      ? cdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 200, body,
        responseHeaders: [{ name: 'content-type', value: 'image/jpeg' }, { name: 'cache-control', value: 'max-age=86400' }]
      })
      : cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    void answer.catch(() => undefined);
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
}

export async function openSession(browser: Browser, baseURL: string, poster: string): Promise<Session> {
  const context = await browser.newContext({ baseURL, viewport: VIEWPORT, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await serveImages(cdp, poster);
  await page.addInitScript({ content: probe });
  await page.addInitScript(library => localStorage.setItem('streamsplease.library.v2', library),
    JSON.stringify(Array.from({ length: LIBRARY_SIZE }, (_, index) => libraryEntry(index))));
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  await page.goto('/?tv');
  return { page, cdp, close: () => context.close() };
}

export async function cpu({ cdp }: Session): Promise<Cpu> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const read = (name: string) => metrics.find(metric => metric.name === name)!.value;
  return {
    task: read('TaskDuration') * 1000, script: read('ScriptDuration') * 1000,
    layout: read('LayoutDuration') * 1000, style: read('RecalcStyleDuration') * 1000, at: read('Timestamp')
  };
}
