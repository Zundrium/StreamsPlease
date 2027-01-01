import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import type { MpvEvent } from 'tauri-plugin-libmpv-api';
import { MpvClient, isMissingMpvInstance, type MpvApi } from '$lib/player/mpv/client';
import { mpvInitialOptions } from '$lib/player/mpv/options';
import { hdrLabel } from '$lib/player/hdr';

type Call = { fn: string; args: unknown[] };

type Overrides = Partial<Record<keyof MpvApi, (...args: unknown[]) => unknown>>;

class FakeMpv {
  readonly calls: Call[] = [];
  private readonly overrides: Overrides;
  private listener: (event: MpvEvent) => void = () => undefined;

  constructor(overrides: Overrides) {
    this.overrides = overrides;
  }

  emit = (event: MpvEvent) => this.listener(event);

  private record(fn: keyof MpvApi, result?: unknown) {
    return async (...args: unknown[]) => {
      this.calls.push({ fn, args });
      const handler = this.overrides[fn];
      return handler ? handler(...args) : result;
    };
  }

  private observe = async (...args: unknown[]) => {
    this.calls.push({ fn: 'observeProperties', args });
    return () => this.calls.push({ fn: 'unobserve', args: [] });
  };

  private listen = async (callback: (event: MpvEvent) => void) => {
    this.calls.push({ fn: 'listenEvents', args: [] });
    this.listener = callback;
    return () => this.calls.push({ fn: 'unlisten', args: [] });
  };

  readonly api = {
    init: this.record('init', 'main'),
    destroy: this.record('destroy'),
    command: this.record('command'),
    setProperty: this.record('setProperty'),
    getProperty: this.record('getProperty', null),
    setVideoMarginRatio: this.record('setVideoMarginRatio'),
    observeProperties: this.observe,
    listenEvents: this.listen
  } as unknown as MpvApi;
}

function fakeApi(overrides: Overrides = {}) {
  return new FakeMpv(overrides);
}

test('the HDR indicator distinguishes the actual source and video output', () => {
  assert.equal(hdrLabel('bt.1886', 'pq', false), '');
  assert.equal(hdrLabel('pq', 'pq', false), 'HDR');
  assert.equal(hdrLabel('hlg', 'pq', false), 'HDR');
  assert.equal(hdrLabel('pq', 'srgb', false), 'HDR → SDR');
  assert.equal(hdrLabel('pq', '', false), 'HDR source');
  assert.equal(hdrLabel('hlg', '', true), 'HDR');
});

test('the Windows renderer uses automatic color negotiation and switches via string properties', async () => {
  const { api, calls } = fakeApi();
  const { commands } = client(api);
  assert.equal(mpvInitialOptions('en')['target-colorspace-hint'], 'auto');
  assert.equal(mpvInitialOptions('en', false)['target-colorspace-hint'], 'no');
  await commands.setHdrOutput(false);
  await commands.setHdrOutput(true);
  assert.deepEqual(calls, [
    { fn: 'setProperty', args: ['target-colorspace-hint', 'no', 'main'] },
    { fn: 'setProperty', args: ['target-colorspace-hint', 'auto', 'main'] }
  ]);
});

function client(api: MpvApi, events: MpvEvent[] = [], loadTimeoutMs = 2000) {
  return new MpvClient(api, {
    windowLabel: 'main',
    observedProperties: [['pause', 'flag']] as const,
    enabled: () => true,
    initialOptions: () => ({ vo: 'gpu-next' }),
    initialMargins: () => ({ top: 1 }),
    onProperty: () => undefined,
    onEvent: (event) => events.push(event),
    loadTimeoutMs
  });
}

test('concurrent ensure calls initialize mpv once and register listeners', async () => {
  const { api, calls } = fakeApi();
  const mpv = client(api);
  await Promise.all([mpv.ensure(), mpv.ensure(), mpv.ensure()]);
  assert.equal(calls.filter((call) => call.fn === 'init').length, 1);
  assert.deepEqual(calls.map((call) => call.fn), ['init', 'observeProperties', 'listenEvents', 'setVideoMarginRatio']);
  assert.ok(mpv.ready && mpv.settled);
});

test('disabled clients never touch the native API', async () => {
  const { api, calls } = fakeApi();
  const mpv = new MpvClient(api, {
    windowLabel: 'main', observedProperties: [] as const, enabled: () => false,
    initialOptions: () => ({}), initialMargins: () => null, onProperty: () => undefined,
    onEvent: () => undefined, loadTimeoutMs: 10
  });
  await mpv.ensure();
  await mpv.syncMargins({ top: 0 });
  assert.equal(calls.length, 0);
});

test('run retries the whole operation once when the instance is missing', async () => {
  const { api, calls } = fakeApi();
  let attempts = 0;
  const result = await client(api).run(async player => {
    attempts += 1;
    await player.setNumber('volume', 50);
    if (attempts === 1) throw new Error('mpv instance not found: main');
    await player.setFlag('pause', true);
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(attempts, 2);
  assert.equal(calls.filter((call) => call.fn === 'init').length, 2);
  assert.ok(calls.some((call) => call.fn === 'unobserve'));
});

test('run never retries after a native panic or other failure', async () => {
  const { api, calls } = fakeApi();
  const mpv = client(api);
  let attempts = 0;
  await assert.rejects(
    mpv.run(async () => {
      attempts += 1;
      throw new Error('mpv worker failed: JoinError::Panic');
    }),
    /JoinError::Panic/
  );
  assert.equal(attempts, 1);
  assert.equal(calls.filter((call) => call.fn === 'init').length, 1);
});

test('the instance reset exception only applies to missing players', () => {
  assert.ok(!isMissingMpvInstance(new Error('JoinError::Panic')));
  assert.ok(isMissingMpvInstance('libmpv-wrapper is not initialized'));
});

function operationArguments(calls: Call[], name: string) {
  return calls.filter(call => call.fn === name).map(call => call.args.slice(0, 2));
}

test('track choices always use string values, with no node reads', async () => {
  const { api, calls } = fakeApi();
  const player = client(api).commands;
  await player.selectTrack('sid', 3);
  await player.selectTrack('aid', 'auto');
  await player.selectTrack('sid', 'no');
  assert.deepEqual(operationArguments(calls, 'setProperty'), [['sid', '3'], ['aid', 'auto'], ['sid', 'no']]);
  assert.deepEqual(operationArguments(calls, 'getProperty'), []);
});

test('load and seek use the exact argument order expected by mpv', async () => {
  const { api, calls } = fakeApi();
  const player = client(api).commands;
  await player.loadFile('http://127.0.0.1/video');
  await player.loadFile('http://127.0.0.1/video', 'start=42');
  await player.seek(12.5);
  assert.deepEqual(operationArguments(calls, 'command'), [
    ['loadfile', ['http://127.0.0.1/video', 'replace']],
    ['loadfile', ['http://127.0.0.1/video', 'replace', -1, 'start=42']],
    ['seek', [12.5, 'absolute+exact']]
  ]);
});

test('read operations use only fixed native formats', async () => {
  const { api, calls } = fakeApi();
  const player = client(api).commands;
  await player.readPath();
  await player.readPausedForCache();
  await player.readTimePosition();
  assert.deepEqual(operationArguments(calls, 'getProperty'), [
    ['path', 'string'], ['paused-for-cache', 'flag'], ['time-pos', 'double']
  ]);
});

test('loadAndWait resolves once mpv reports the expected path', async () => {
  const fake = fakeApi({ getProperty: () => 'http://127.0.0.1:1/torrents/1/stream/0/a.mkv' });
  const forwarded: MpvEvent[] = [];
  const mpv = client(fake.api, forwarded);
  await mpv.ensure();
  const loading = mpv.loadAndWait('http://127.0.0.1:1/torrents/1/stream/0/a.mkv', 'http://127.0.0.1:1/torrents/1/stream/0');
  await settle();
  fake.emit({ event: 'file-loaded' } as MpvEvent);
  await loading;
  assert.equal(forwarded[0]?.event, 'file-loaded');
});

test('loadAndWait rejects on load errors and when the client is reset', async () => {
  const fake = fakeApi();
  const mpv = client(fake.api);
  await mpv.ensure();
  const failing = mpv.loadAndWait('http://x/a', 'http://x');
  await settle();
  fake.emit({ event: 'end-file', reason: 'error' } as MpvEvent);
  await assert.rejects(failing, /could not load the requested media/);

  const reset = mpv.loadAndWait('http://x/b', 'http://x');
  await settle();
  mpv.reset();
  await assert.rejects(reset, /reset during a media load/);
  assert.ok(!mpv.ready);
});

test('loadAndWait times out when mpv never confirms the file', async () => {
  const fake = fakeApi();
  const mpv = client(fake.api, [], 50);
  await mpv.ensure();
  await assert.rejects(mpv.loadAndWait('http://x/a', 'http://x'), /did not finish restoring/);
});

test('margin syncs skip unsettled clients and swallow missing-instance errors without recreating mpv', async () => {
  const fake = fakeApi({
    setVideoMarginRatio: () => {
      throw new Error('mpv instance not found');
    }
  });
  const mpv = client(fake.api);
  await mpv.syncMargins({ top: 0 });
  assert.equal(fake.calls.length, 0);
  await assert.rejects(mpv.ensure());
  assert.ok(!mpv.ready);
});

test('destroy marks the client unready before tearing down the native instance', async () => {
  const fake = fakeApi();
  const mpv = client(fake.api);
  await mpv.ensure();
  const destroying = mpv.destroy();
  assert.ok(!mpv.ready);
  await destroying;
  assert.ok(fake.calls.some((call) => call.fn === 'destroy'));
});

test('disposal during startup never registers new listeners or issues player commands', async () => {
  const { api, calls } = fakeApi();
  const mpv = client(api);
  const starting = mpv.ensure();
  mpv.dispose();
  await assert.rejects(starting, /closed/);
  await assert.rejects(mpv.run(player => player.stop()), /closed/);
  assert.equal(mpv.ready, false);
  assert.deepEqual(calls.map(call => call.fn), ['init']);
});

test('a late registration is unregistered immediately after disposal', async () => {
  const { api, calls } = fakeApi();
  const registering = Promise.withResolvers<() => void>();
  const mpv = client({ ...api, listenEvents: () => registering.promise });
  const starting = mpv.ensure();
  await settle();
  mpv.dispose();
  let unsubscribed = 0;
  registering.resolve(() => { unsubscribed += 1; });
  await assert.rejects(starting, /closed/);
  assert.equal(unsubscribed, 1);
  assert.equal(calls.filter(call => call.fn === 'unobserve').length, 1);
  assert.equal(mpv.ready, false);
});

test('late native events cannot update a disposed client', async () => {
  const fake = fakeApi();
  const forwarded: MpvEvent[] = [];
  const mpv = client(fake.api, forwarded);
  await mpv.ensure();
  mpv.dispose();
  fake.emit({ event: 'file-loaded' } as MpvEvent);
  assert.deepEqual(forwarded, []);
  assert.equal(mpv.settled, false);
});
