import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';

function recordPreviewImports(t: TestContext) {
  const imports = new Set<string>();
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.includes('/backend/preview/')) imports.add(specifier);
      return next(specifier, context);
    }
  });
  t.after(() => hooks.deregister());
  return imports;
}

test('the native backend loads no browser handlers or sample data', async t => {
  const imports = recordPreviewImports(t);
  const invoke = async (command: string) => ({ appVersion: command });
  const desktop = { __TAURI_INTERNALS__: { invoke } };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: desktop });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const { callBackend } = await import('$lib/backend/invoke');
  assert.equal((await callBackend('runtime_info')).appVersion, 'runtime_info');
  assert.deepEqual([...imports], []);
});

test('outside Tauri the same call loads the browser implementation', async () => {
  const { callBackend } = await import('$lib/backend/invoke');
  const runtime = await callBackend('runtime_info');
  assert.match(runtime.appVersion, /\(preview\)$/);
  assert.deepEqual(await callBackend('hdr_formats'), []);
});

test('only an explicit preview scenario advertises simulated HDR support', async t => {
  const preview = { location: { search: '?hdr=1' } };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: preview });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const { callBackend } = await import('$lib/backend/invoke');
  assert.deepEqual(await callBackend('hdr_formats'), ['hdr10', 'hlg']);
  preview.location.search = '?hdr=0';
  assert.deepEqual(await callBackend('hdr_formats'), []);
});
