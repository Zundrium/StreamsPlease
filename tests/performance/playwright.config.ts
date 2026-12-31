import { defineConfig } from '@playwright/test';
import browser from '../browser/playwright.config';

export default defineConfig({
  ...browser,
  testMatch: '*.spec.ts',
  outputDir: '../../artifacts/performance/failures',
  workers: 1,
  timeout: 15 * 60_000,
  use: { baseURL: browser.use?.baseURL, channel: browser.use?.channel },
  projects: [{ name: 'tv' }]
});
