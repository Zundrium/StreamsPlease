import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function checkScripts(t, source) {
  const dir = mkdtempSync(join(tmpdir(), 'streamsplease checks '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'test.ps1'), source);
  const check = join(import.meta.dirname, 'check.mjs');
  return spawnSync(process.execPath, [check, dir, dir], { encoding: 'utf8' });
}

test('PowerShell functions, methods and script blocks share the 15-line limit', t => {
  const lines = '\n'.repeat(15);
  const script = [
    `function Valid {${lines.slice(1)}}`,
    `function Long {${lines}}`,
    `class Player { [void] Play() {${lines}} }`,
    `$callback = {${lines}}`
  ].join('\n');
  const result = checkScripts(t, script);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /1 files, 3 issues/);
  assert.match(result.stderr, /Long spans 16 lines/);
  assert.match(result.stderr, /Play spans 16 lines/);
  assert.match(result.stderr, /Script block spans 16 lines/);
});

test('the architecture check fails on malformed PowerShell', t => {
  const result = checkScripts(t, 'function MissingBrace {');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /test\.ps1:1/);
});
