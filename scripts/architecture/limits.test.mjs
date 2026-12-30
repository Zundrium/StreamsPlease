import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectSource } from './limits.mjs';

const body = count => '\n'.repeat(count - 1);

test('file limit includes blank lines and counts the final unterminated line', () => {
  assert.deepEqual(inspectSource('a.ts', '\n'.repeat(800)), []);
  assert.match(inspectSource('a.ts', '\n'.repeat(800) + 'let a;')[0], /801 lines/);
});

for (const [path, declaration] of [
  ['a.ts', 'class Example { async act() {BODY} }'],
  ['a.ts', 'const act = () => {BODY};'],
  ['a.svelte', '<script lang="ts">function act() {BODY}</script>'],
  ['a.svelte', '<script module>const act = () => {BODY};</script>'],
  ['a.svelte', '<div onclick={() => {BODY}}></div>'],
  ['a.rs', 'impl Example { pub async fn act(&self) {BODY} }'],
  ['a.rs', 'fn example() {} const ACT: fn() = || {BODY};'],
  ['a.kt', 'val act = { item: Int -> BODY }'],
  ['a.kt', 'class Example { fun act() {BODY} }']
]) {
  test(`15 lines inclusive for ${declaration}`, () => {
    assert.deepEqual(inspectSource(path, declaration.replace('BODY', body(15))), []);
    assert.match(inspectSource(path, declaration.replace('BODY', body(16)))[0], /16 lines/);
  });
}

test('the same limit applies to scenarios and test helpers', () => {
  const rust = `#[tokio::test]\nasync fn scenario() {${body(20)}}\nfn helper() {${body(20)}}`;
  const ts = `test("scenario", () => {${body(20)}});\nfunction helper() {${body(20)}}`;
  for (const [path, code] of [['tests.rs', rust], ['a.test.ts', ts]]) {
    const problems = inspectSource(path, code);
    assert.equal(problems.length, 2);
    assert.match(problems[1], /helper spans/);
  }
});

test('native button markup is private to the shared primitive', () => {
  const markup = '<button>Save</button>';
  assert.deepEqual(inspectSource('src/lib/ui/button/button.svelte', markup), []);
  assert.match(inspectSource('a.svelte', markup)[0], /Use Button/);
});

test('native reads have an explicit property and format pair inside MpvCommands', () => {
  const client = 'src/lib/player/mpv/client.ts';
  const read = "api.getProperty<string>('path', 'string', label)";
  assert.deepEqual(inspectSource(client, read), []);
  assert.match(inspectSource(client, "api.getProperty('track-list', 'node')")[0], /Unsafe mpv/);
  assert.match(inspectSource(client, "api.getProperty('path', fmt)")[0], /Unsafe mpv/);
  assert.match(inspectSource('src/lib/app/other.ts', read)[0], /MpvCommands/);
});

test('native imports have designated owners in both modules and components', () => {
  const path = 'src/lib/pages/player/Player.svelte';
  const script = code => `<script lang="ts">\n${code}\n</script>`;
  const plugin = "import * as mpv from 'tauri-plugin-libmpv-api'";
  const ipc = "import { invoke as send } from '@tauri-apps/api/core'";
  assert.match(inspectSource(path, script(plugin))[0], /:2 Inject/);
  assert.match(inspectSource(path, script(ipc))[0], /:2 Use callBackend/);
  assert.deepEqual(inspectSource(path, script(plugin.replace('import ', 'import type '))), []);
});
