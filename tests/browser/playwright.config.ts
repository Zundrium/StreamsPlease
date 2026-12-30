import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: '.',
  outputDir: '../../artifacts/browser',
  reporter: 'list',
  use: {
    baseURL: origin,
    channel: process.platform === 'win32' ? 'msedge' : 'chromium',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } }
  ],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    cwd: '../..',
    url: origin,
    reuseExistingServer: false
  }
});
