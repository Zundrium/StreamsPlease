import assert from 'node:assert/strict';
import test from 'node:test';
import { HostController } from '$lib/room/host-controller';
import { MAX_QUEUE_ITEMS, parseRoomEvent } from '$lib/room/protocol';
import { WatchQueue } from '$lib/room/queue';
import { isTorrentLink, linkMedia, mediaLabel } from '$lib/torrent/media';
import { controllerFixtures, MAGNET, media, settle } from './room-fakes.ts';

function setup(automatic = false) {
  const { time, transport, player, options } = controllerFixtures();
  const host = new HostController({ ...options, name: 'Sem', automatic, resumeAt: () => 30 });
  player.listener = (local) => host.localChanged(local);
  host.handleEvent({ type: 'peerJoined', id: 1, person: 1, name: 'Alice' });
  const episodes = () => host.queue.map((item) => item.episode);
  return { time, transport, player, host, episodes };
}

test('the queue holds each episode once, up to its limit', () => {
  const queue = new WatchQueue();
  assert.equal(queue.add(media('02'), 1, 'Alice'), true);
  assert.equal(queue.add(media('2'), 0, 'Sem'), false);
  for (let episode = 3; queue.items.length < MAX_QUEUE_ITEMS; episode += 1) queue.add(media(String(episode)), 0, 'Sem');
  assert.equal(queue.add(media('99'), 0, 'Sem'), false);
  assert.equal(queue.remove(1, 2), false);
  assert.equal(queue.remove(1, 1), true);
  const event = { type: 'queue', items: queue.items };
  assert.deepEqual(parseRoomEvent(event), event);
  assert.equal(parseRoomEvent({ type: 'queue', items: [queue.items[0], queue.items[0]] }), null);
  assert.equal(parseRoomEvent({ type: 'queue', items: [{ ...queue.items[0], magnet: 'x' }] }), null);
});

async function sharedQueue() {
  const fixture = setup();
  const { time, transport, host } = fixture;
  host.enqueue(media('02'));
  host.handleEvent({ type: 'peerEnqueue', id: 1, media: media('03') });
  host.handleEvent({ type: 'peerEnqueue', id: 9, media: media('04') });
  await time.advance(300);
  assert.deepEqual(transport.last('queue')?.items.map((item) => [item.episode, item.addedByName]), [['02', 'Sem'], ['03', 'Alice']]);
  assert.ok(!('magnet' in host.queue[0]));
  return fixture;
}

test('everyone adds episodes, guests remove only their own and the host removes any', async () => {
  const { host, episodes } = await sharedQueue();
  const [first, second] = host.queue;
  host.handleEvent({ type: 'peerDequeue', id: 1, item: first.id });
  assert.deepEqual(episodes(), ['02', '03']);
  host.handleEvent({ type: 'peerDequeue', id: 1, item: second.id });
  host.dequeue(first.id);
  assert.deepEqual(episodes(), []);
});

async function playingQueue() {
  const fixture = setup();
  const { time, player, host } = fixture;
  host.load(media('01'), 0);
  await settle();
  player.ready();
  await settle();
  host.handleEvent({ type: 'peerStatus', id: 1, status: { epoch: 1, phase: 'ready', progress: null, confirmed: false } });
  await time.advance(1_000);
  assert.equal(host.roomState.playing, true);
  host.enqueue(media('02'));
  host.enqueue(media('03'));
  return fixture;
}

test('the next queued episode starts when the current one ends', async () => {
  const { player, host, episodes } = await playingQueue();
  player.set({ position: 1_400, paused: true });
  await settle();
  assert.equal(host.roomState.media?.episode, '02');
  assert.equal(host.roomState.playing, false);
  assert.equal(host.wantsPlay, true);
  assert.ok(player.calls.includes('load:02@30'));
  assert.deepEqual(episodes(), ['03']);
  host.playQueued(host.queue[0].id);
  assert.equal(host.roomState.media?.episode, '03');
  assert.deepEqual(episodes(), []);
});

test('the episode that is playing cannot be queued', () => {
  const { host, episodes } = setup();
  host.load(media('01'), 0);
  host.enqueue(media('1'));
  host.handleEvent({ type: 'peerEnqueue', id: 1, media: media('01') });
  assert.deepEqual(episodes(), []);
});

test('an automatic room keeps its queue once the last guest leaves', () => {
  const { host, episodes } = setup(true);
  host.load(media('01'), 0);
  host.enqueue(media('02'));
  host.handleEvent({ type: 'peerLeft', id: 1, reason: 'left' });
  assert.equal(host.roomState.media, null);
  assert.deepEqual(episodes(), ['02']);
  assert.equal(host.roster.length, 1);
});

test('a room takes over an existing queue and tells its guests', async () => {
  const queue = new WatchQueue();
  queue.add(media('02'), 3, 'Alice');
  const { time, transport, options } = controllerFixtures();
  const host = new HostController({ ...options, name: 'Sem', queue });
  await time.advance(300);
  assert.deepEqual(transport.last('queue')?.items.map((item) => [item.episode, item.addedBy, item.addedByName]), [['02', 0, 'Sem']]);
  host.dispose();
});

const link = (digit: string) => linkMedia({ magnet: MAGNET, infoHash: digit.repeat(40), title: ' Big\u202e Movie ' });

test('a guest link gets a clean title and is distinct from a catalog episode', () => {
  assert.equal(link('a').title, 'Big Movie');
  assert.equal(mediaLabel(link('a')), 'Big Movie');
  assert.equal(isTorrentLink(link('a')), true);
  assert.equal(isTorrentLink(media()), false);
});

test('a link from a guest starts right away, unless something is already playing', async () => {
  const { host, player } = setup();
  host.handleEvent({ type: 'peerEnqueue', id: 1, media: link('a') });
  assert.equal(host.roomState.media?.slug, link('a').slug);
  assert.equal(host.queue.length, 0);
  host.handleEvent({ type: 'peerEnqueue', id: 1, media: link('b') });
  assert.equal(host.roomState.media?.slug, link('a').slug);
  assert.equal(host.queue.length, 1);
  await settle();
  assert.ok(player.calls.includes('load:@30'));
});

test('a guest link joins the queue during solo playback', async () => {
  const solo = setup();
  solo.player.ready({ loaded: true });
  await settle();
  solo.host.handleEvent({ type: 'peerEnqueue', id: 1, media: link('a') });
  assert.equal(solo.host.roomState.media, null);
  assert.equal(solo.host.queue.length, 1);
});
