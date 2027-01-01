import assert from 'node:assert/strict';
import test from 'node:test';
import { TorrentSession, type TorrentBackend } from '$lib/torrent/session';
import type { AddTorrentResponse, CurrentTorrent, TorrentFile } from '$lib/torrent/types';

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50 && !condition(); attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(condition());
}

function file(name: string, length = 10): TorrentFile {
  return { name, components: [name], length, included: true };
}

function response(id: number, files: TorrentFile[] = [file('episode.mkv')]): AddTorrentResponse {
  return { id, output_folder: '', details: { info_hash: String(id), output_folder: '', files } };
}

function hooks(events: string[]) {
  return {
    stopPlayback: async (previous: CurrentTorrent) => void events.push(`stop ${previous.id}`),
    onCleared: () => events.push('cleared'),
    onStarted: (torrent: CurrentTorrent) => void events.push(`started ${torrent.id}`)
  };
}

function harness(add: TorrentBackend['addMagnet'], release: TorrentBackend['release'] = async () => undefined) {
  const events: string[] = [];
  const released: number[] = [];
  const backend: TorrentBackend = {
    addMagnet: add,
    release: async (id) => {
      released.push(id);
      await release(id);
    }
  };
  return { session: new TorrentSession(backend, hooks(events)), events, released };
}

test('solo metadata waits can cross timeouts without acquiring multiple sessions', async () => {
  const ids: (number | undefined)[] = [];
  const { session, events } = harness(async (_magnet, _episode, id) => {
    ids.push(id);
    return ids.length < 3 ? null : response(7);
  });
  assert.equal((await session.start('slow', '03', true)).status, 'started');
  assert.equal(typeof ids[0], 'number');
  assert.deepEqual(ids, [ids[0], ids[0], ids[0]]);
  assert.deepEqual(events, ['started 7']);
});

function cancellable() {
  const started = Promise.withResolvers<number | undefined>();
  const lookup = Promise.withResolvers<null>();
  const cancelled: number[] = [];
  const session = new TorrentSession({
    addMagnet: async (name, _episode, id) => {
      if (name !== 'slow') return response(2);
      started.resolve(id);
      return lookup.promise;
    },
    cancelMagnet: async id => { cancelled.push(id); lookup.resolve(null); },
    release: async () => undefined
  }, hooks([]));
  return { session, started: started.promise, cancelled };
}

test('switching or stopping cancels an outstanding solo lookup before the queue advances', async () => {
  for (const stop of [false, true]) {
    const { session, started, cancelled } = cancellable();
    const first = session.start('slow', '02', true);
    const id = await started;
    assert.ok(id !== undefined);
    const next = stop ? session.stop() : session.start('next', '02', true);
    assert.deepEqual(cancelled, [id]);
    assert.equal((await first).status, 'superseded');
    await next;
    assert.equal(session.current?.id, stop ? undefined : 2);
  }
});

test('room lookups stay bounded and genuine solo errors remain actionable', async () => {
  const { session } = harness(async (_magnet, _episode, id) => {
    if (id !== undefined) throw new Error('Invalid torrent');
    return null;
  });
  await assert.rejects(session.start('room'), /file list/);
  await assert.rejects(session.start('solo', '02', true), /Invalid torrent/);
});

test('switches episode selections in the same cached pack and skips larger excluded files', async () => {
  const { session, released } = harness(async (magnet, requested) => {
    assert.equal(magnet, 'pack');
    return response(5, ['01', '02', '11'].map((number) => ({
      ...file('Episode ' + number + '.mkv', Number(number) * 100), included: number === requested
    })));
  });
  await session.start('pack', '02');
  assert.equal(session.current?.fileId, 1);
  await session.start('pack', '01');
  assert.equal(session.current?.fileId, 0);
  assert.deepEqual(released, [5]);
  await assert.rejects(session.start('pack', '03'), /supported video/);
  assert.equal(session.current, null);
});

test('starting a torrent selects its video and replaces the previous session', async () => {
  let next = 1;
  const { session, events, released } = harness(async () => response(next++, [file('a.ass'), file('a.mkv', 50)]));
  const first = await session.start('magnet:?xt=urn:btih:a');
  assert.equal(first.status, 'started');
  assert.equal(session.current?.fileId, 1);
  await session.start('magnet:?xt=urn:btih:b');
  assert.deepEqual(events, ['started 1', 'stop 1', 'cleared', 'started 2']);
  assert.deepEqual(released, [1]);
  assert.equal(session.current?.id, 2);
});

function deferredStarts(firstId: number) {
  const releases: Array<() => void> = [];
  let next = firstId;
  const backend = harness(() => new Promise((resolve) => {
    const id = next++;
    releases.push(() => resolve(response(id)));
  }));
  return { ...backend, releases };
}

test('a start issued while another is mid-flight supersedes it and releases its torrent', async () => {
  const { session, released, releases } = deferredStarts(10);
  const first = session.start('magnet:?first');
  await waitFor(() => releases.length === 1);
  const second = session.start('magnet:?second');
  releases[0]();
  assert.deepEqual(await first, { status: 'superseded' });
  assert.deepEqual(released, [10]);
  await waitFor(() => releases.length === 2);
  releases[1]();
  assert.equal((await second).status, 'started');
  assert.equal(session.current?.id, 11);
});

test('back-to-back starts skip the superseded one before it reaches the engine', async () => {
  const added: string[] = [];
  const { session, released } = harness(async (magnet) => {
    added.push(magnet);
    return response(added.length);
  });
  const [first, second] = await Promise.all([session.start('magnet:?a'), session.start('magnet:?b')]);
  assert.deepEqual(first, { status: 'superseded' });
  assert.equal(second.status, 'started');
  assert.deepEqual(added, ['magnet:?b']);
  assert.deepEqual(released, []);
});

test('stopping releases the current torrent and is a no-op when nothing plays', async () => {
  const { session, events, released } = harness(async () => response(5));
  await session.stop();
  assert.deepEqual(events, []);
  await session.start('magnet:?a');
  await session.stop();
  assert.deepEqual(events, ['started 5', 'stop 5', 'cleared']);
  assert.deepEqual(released, [5]);
  assert.equal(session.current, null);
});

test('stopping supersedes a start in flight and releases its torrent', async () => {
  const { session, events, released, releases } = deferredStarts(6);
  const start = session.start('magnet:?a');
  await waitFor(() => releases.length === 1);
  const stop = session.stop();
  releases[0]();
  assert.deepEqual(await start, { status: 'superseded' });
  await stop;
  assert.deepEqual(events, []);
  assert.deepEqual(released, [6]);
  assert.equal(session.current, null);
});

function deferredActivation() {
  const activation = Promise.withResolvers<void>();
  const starting = Promise.withResolvers<() => boolean>();
  const events: string[] = [];
  const backend = {
    addMagnet: async () => response(7),
    release: async (id: number) => void events.push(`release ${id}`)
  };
  const onStarted = (_: CurrentTorrent, isCurrent: () => boolean) => {
    starting.resolve(isCurrent);
    return activation.promise;
  };
  const session = new TorrentSession(backend, { ...hooks(events), onStarted });
  return { session, starting, activation, events };
}

test('stopping while the player initializes supersedes that start and releases it once', async () => {
  const { session, starting, activation, events } = deferredActivation();
  const start = session.start('magnet:?first');
  const isCurrent = await starting.promise;
  assert.equal(isCurrent(), true);
  const stopped = session.stop();
  assert.equal(isCurrent(), false);
  activation.resolve();
  assert.deepEqual(await start, { status: 'superseded' });
  await stopped;
  assert.deepEqual(events, ['stop 7', 'release 7', 'cleared']);
  assert.equal(session.current, null);
});

test('a replacement while the player initializes owns the next activation even with the same torrent ID', async () => {
  const { session, starting, activation, events } = deferredActivation();
  const first = session.start('magnet:?first', '01');
  const isCurrent = await starting.promise;
  const next = session.start('magnet:?first', '02');
  assert.equal(isCurrent(), false);
  activation.resolve();
  assert.deepEqual(await first, { status: 'superseded' });
  assert.equal((await next).status, 'started');
  assert.equal(session.current?.id, 7);
  assert.deepEqual(events, ['stop 7', 'release 7', 'cleared']);
});

test('torrents without a playable video are released and reported', async () => {
  const { session, released } = harness(async () => response(4, [file('notes.txt')]));
  await assert.rejects(session.start('magnet:?x'), /does not contain a supported video file/);
  assert.deepEqual(released, [4]);
  assert.equal(session.current, null);
});

test('a failed release never blocks the next start', async (t) => {
  let next = 1;
  const { session } = harness(
    async () => response(next++),
    async () => {
      throw new Error('already gone');
    }
  );
  const warning = t.mock.method(console, 'warn', () => undefined);
  await session.start('magnet:?a');
  const result = await session.start('magnet:?b');
  assert.equal(result.status, 'started');
  assert.equal(warning.mock.callCount(), 1);
});

test('engine errors surface only for the latest start', async () => {
  let fail = true;
  const { session } = harness(async () => {
    if (fail) throw new Error('engine down');
    return response(1);
  });
  await assert.rejects(session.start('magnet:?a'), /engine down/);
  const stale = session.start('magnet:?b');
  fail = false;
  const latest = session.start('magnet:?c');
  assert.deepEqual(await stale, { status: 'superseded' });
  assert.equal((await latest).status, 'started');
});
