import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const readJson = path => JSON.parse(read(path));

function crateVersion(file, name) {
  const section = read(file).split(/^\[\[?package\]?\]\s*$/m)
    .find(text => text.includes(`name = "${name}"`));
  return section?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
}

test('the frontend, Tauri package and both lockfiles have one release version', () => {
  const { name, version } = readJson('package.json');
  const lock = readJson('package-lock.json');
  assert.equal(lock.version, version, 'package-lock.json');
  assert.equal(lock.packages[''].version, version, 'npm root package');
  assert.equal(readJson('src-tauri/tauri.conf.json').version, version, 'tauri.conf.json');
  assert.equal(crateVersion('src-tauri/Cargo.toml', name), version, 'Cargo.toml');
  assert.equal(crateVersion('src-tauri/Cargo.lock', name), version, 'Cargo.lock');
});
