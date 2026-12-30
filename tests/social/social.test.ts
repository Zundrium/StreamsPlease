import assert from 'node:assert/strict';
import test from 'node:test';
import { PREVIEW_PEOPLE, previewInvite } from '$lib/backend/preview/social';
import { followSharedSeries } from '$lib/library/membership';
import { parseRoomEvent } from '$lib/room/protocol';
import { friendCodeFromInvite, friendId } from '$lib/social/codes';
import { parseAccepted, parseProfile, parseSocialEvent, parseStatus, parseWatching } from '$lib/social/protocol';
import { invitationEpisode, markSeries, parseMarks, playableEpisodes, sameSeries, sharedPosition, suggestedEpisode } from '$lib/social/watching';
import type { ShowDetails } from '$lib/catalog/types';
import { MAGNET, media } from '../room/room-fakes.ts';

const { self, alice, mika } = PREVIEW_PEOPLE;
const id = friendId(self.code);
const other = friendId(alice.code);
const second = friendId(mika.code);
const invite = previewInvite(alice);
const watching = { title: 'Sintel', episode: '01' };
const request = { id, from: alice, type: 'invitation', watching };

test('friend activity must contain exactly its own title and episode', () => {
  assert.deepEqual(parseWatching(watching), watching);
  assert.equal(parseWatching(Object.create(watching)), null);
  assert.equal(parseWatching({ ...watching, extra: true }), null);
});

test('friend codes are distinct from room tickets and only reference known relays', () => {
  assert.equal(friendCodeFromInvite(invite), alice.code);
  assert.equal(friendId(invite), '');
  assert.equal(friendCodeFromInvite(alice.code), '');
  for (const bad of [invite + '#another', invite.split('#')[0], 'sproom1:abc', invite + '\n', invite.replace('#', '@')]) {
    assert.equal(friendCodeFromInvite(bad), '');
  }
  for (const bad of [null, 42, 'spfriend1:user', alice.code + '@extra', alice.code.replace('euc1-1', 'fake'), alice.code.replace(other, '0'.repeat(52)), alice.code + '/path']) {
    assert.equal(friendId(bad), '');
  }
});

test('profiles and room rosters only admit distinct, well-formed friend identities', () => {
  assert.deepEqual(parseProfile({ id, friends: [alice, mika] }), { id, friends: [alice, mika] });
  for (const friends of [[self], [alice, alice], [null], [{ ...alice, name: 'A\u202eB' }], [{ ...alice, name: '' }]]) {
    assert.equal(parseProfile({ id, friends }), null);
  }
  const guest = { type: 'peerJoined', id: 1, person: 1, name: 'Alice', friendCode: alice.code };
  assert.deepEqual(parseRoomEvent(guest), guest);
  assert.equal(parseRoomEvent({ ...guest, friendCode: invite }), null);
  const peer = { id: 1, name: 'Alice', host: false, phase: 'idle', progress: null, confirmed: false, blocking: false, friendCode: alice.code };
  assert.equal(parseRoomEvent({ type: 'roster', participants: [peer, { ...peer, id: 2 }] }), null);
});

test('activity and invitation popups reject paths, control codes and unknown fields', () => {
  assert.deepEqual(parseSocialEvent(request), request);
  assert.deepEqual(parseSocialEvent({ id, type: 'expired' }), { id, type: 'expired' });
  assert.equal(parseSocialEvent({ ...request, invite }), null);
  assert.equal(parseSocialEvent({ ...request, type: 'friendRequest' }), null);
  assert.equal(parseSocialEvent({ ...request, id: '1' }), null);
  for (const title of ['', ' ', '\\\\server\\file', ' /home/file', 'A\u202eB', MAGNET, 'MAGNET:?xt=abc', 'a'.repeat(201)]) {
    assert.equal(parseSocialEvent({ ...request, watching: { ...watching, title } }), null);
  }
  assert.equal(parseWatching({ ...watching, episode: 'a/b' }), null);
  assert.equal(parseWatching({ ...watching, magnet: MAGNET }), null);
});

const invalidSeries = [
  { slug: '../file' }, { slug: '' }, { title: '' }, { anilistId: 0 },
  { imageUrl: 'http://example.com/a.jpg' }, { imageUrl: '//example.com/a.jpg' }, { magnet: MAGNET }
];

test('sync invitations reject invalid identity, unsafe artwork and magnets', () => {
  const { slug, title, imageUrl, anilistId } = media();
  const series = { slug, title, imageUrl, anilistId };
  const sync = { id, from: alice, type: 'sync', series };
  assert.deepEqual(parseSocialEvent(sync), sync);
  for (const bad of invalidSeries) {
    assert.equal(parseSocialEvent({ ...sync, series: { ...series, ...bad } }), null);
  }
});

test('an accepted invitation or rejoin must point to the expected friend', () => {
  const reply = { friend: alice, invite };
  const status = { person: alice, watching, rejoin: invite };
  assert.deepEqual(parseAccepted(reply, other, true), reply);
  assert.equal(parseAccepted(reply, second, true), null);
  assert.equal(parseAccepted(reply, other, false), null);
  assert.equal(parseAccepted({ ...reply, invite: previewInvite(mika) }, other, true), null);
  assert.deepEqual(parseStatus(status, other), status);
  assert.equal(parseStatus(status, second), null);
  assert.equal(parseStatus({ ...status, rejoin: previewInvite(mika) }, other), null);
  assert.equal(parseStatus({ ...status, extra: true }, other), null);
});

function sharedBookmarks() {
  const first = markSeries([], media(), [second, other], { episode: '01', position: 56.9, duration: 120 });
  assert.equal(sharedPosition(first[0], '1'), 56);
  assert.equal(sharedPosition(first[0], '02'), 0);
  assert.equal(suggestedEpisode(['01', '02', '03'], first[0]), '01');
  assert.equal(markSeries(first, media(), [other, second]), first);
  const marks = markSeries(first, media(), [other], { episode: '02', position: 119, duration: 120 });
  assert.equal(marks.length, 1);
  assert.deepEqual(marks[0].members, [other]);
  assert.equal(sharedPosition(marks[0], '02'), 0);
  assert.equal(suggestedEpisode(['01', '02', '03'], marks[0]), '03');
  assert.equal(suggestedEpisode(['01', '02', '03'], undefined, '2'), '02');
  return { marks, first };
}

test('synced series prefer AniList IDs, keep one bookmark and normalize saved data', () => {
  const { marks, first } = sharedBookmarks();
  assert.equal(sameSeries(media(), { slug: 'renamed', anilistId: 7 }), true);
  assert.equal(sameSeries(media(), { slug: 'sintel', anilistId: 8 }), false);
  assert.equal(markSeries(marks, { ...media(), anilistId: 8 }, [other]).length, 2);
  assert.deepEqual(parseMarks([...marks, ...first], [other, second]), [{ ...marks[0], members: [other, second].sort() }]);
  assert.deepEqual(parseMarks(first, [other]), [{ ...first[0], members: [other] }]);
  const invalid = [{ position: -1 }, { position: 1e9 }, { slug: '../file' }, { members: [other, other] }, { members: [] }, { completed: 'true' }];
  assert.deepEqual(parseMarks([null, ...invalid.map((bad) => ({ ...marks[0], ...bad })), ...marks], [other]), marks);
  assert.equal(JSON.stringify(marks).includes('magnet'), false);
  assert.equal(JSON.stringify(marks).includes('relay'), false);
});

test('the invitation picker uses playable episodes, selected quality and consistent show identity', () => {
  const release = (episode: string) => ({
    show: 'Sintel', time: '', release_date: '', episode,
    downloads: [{ magnet: MAGNET, torrent: '', res: '720' }, { magnet: MAGNET, torrent: '', res: '1080' }]
  });
  const details: ShowDetails = {
    title: 'Sintel', slug: 'sintel', metadata_id: 7, synopsis: '', image_url: media().imageUrl, batch: {},
    episode: { a: release('12'), b: release('02'), c: { ...release('03'), downloads: [] } }
  };
  assert.deepEqual(playableEpisodes(details), ['02', '12']);
  assert.deepEqual(invitationEpisode(media(), details, '02', '720'), { ...media('02'), quality: '720' });
  assert.throws(() => invitationEpisode(media(), details, '03', '720'), /available/);
  assert.throws(() => invitationEpisode(media(), { ...details, metadata_id: 8 }, '02', '720'), /different series/);
  assert.throws(() => invitationEpisode(media(), { ...details, title: 'x'.repeat(201) }, '02', '720'), /shared/);
});

test('accepting a shared show preserves existing library metadata and watched progress', () => {
  const added = followSharedSeries([], media());
  assert.equal(added[0].following, true);
  assert.deepEqual(added[0].availableEpisodes, ['01']);
  const existing = [{ ...added[0], following: false, libraryDismissed: true, watchedEpisodes: ['01'], title: 'Local' }];
  assert.equal(followSharedSeries(existing, { ...media(), anilistId: 8 }), existing);
  const followed = followSharedSeries(existing, media('02'));
  assert.equal(followed[0].title, 'Local');
  assert.equal(followed[0].following, true);
  assert.deepEqual(followed[0].watchedEpisodes, ['01']);
  assert.equal(followSharedSeries(followed, media()), followed);
  assert.equal(followSharedSeries(existing, { ...media(), slug: '../path' }), existing);
});
