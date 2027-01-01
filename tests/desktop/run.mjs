import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { videoFixture } from './fixture.mjs';
import { removeTestData, withPlayer } from './instance.mjs';
import { checkFixture, checkControls, checkHdr, checkRemoval } from './controls.mjs';
import { checkRoom } from './room.mjs';
import { checkNearby } from './nearby.mjs';
import { checkTrailer } from './trailer.mjs';
import { checkVpn } from './vpn.mjs';

async function exercise(run) {
  await withPlayer(run, 'host', async host => {
    await checkFixture(host, run.fixture);
    await checkControls(host.page, run.fixture.magnet);
    if (process.argv.includes('--hdr')) await checkHdr(host.page);
    if (process.argv.includes('--room')) await exerciseRoom(run, host);
    if (process.argv.includes('--vpn')) await checkVpn(host.page);
    if (process.argv.includes('--trailer')) await checkTrailer(host.page);
    await checkRemoval(host.page);
  });
}

async function exerciseRoom(run, host) {
  await withPlayer(run, 'guest', async guest => {
    await checkFixture(guest, run.fixture);
    await checkRoom(host.page, guest.page);
  });
}

function testServer() {
  return createServer({ server: { host: '127.0.0.1', port: 5173, strictPort: false }, logLevel: 'warn' });
}

async function runDesktop() {
  if (process.platform !== 'win32') throw new Error('Use Windows Node and ffmpeg.exe for the desktop test');
  mkdirSync('artifacts', { recursive: true });
  const folder = mkdtempSync(resolve('artifacts', 'native-test-'));
  const server = await testServer();
  try {
    await server.listen();
    const { port } = server.httpServer.address();
    const check = process.argv.includes('--nearby') ? checkNearby : exercise;
    await check({ folder, origin: `http://127.0.0.1:${port}`, fixture: videoFixture(folder) });
  } finally {
    await server.close();
    removeTestData(folder);
  }
}

await runDesktop();
