import assert from 'node:assert/strict';
import test from 'node:test';
import { preferredDownload, scheduledProvider, trailerLinks } from '$lib/catalog/media';
import {
  decodeEntities,
  metadataLabel,
  posterSources,
  posterUrl,
  releaseLabels,
  scoreHue,
  seasonLabel,
  seasonOrdinal
} from '$lib/catalog/presentation';
import { validCatalogRequest, validSearchQuery } from '$lib/catalog/providers';
import { matchArchiveSeason } from '$lib/catalog/matching';

test('posterUrl only passes absolute https URLs', () => {
  assert.equal(posterUrl('/imgs/a.jpg'), '');
  assert.equal(posterUrl('imgs/a.jpg'), '');
  assert.equal(posterUrl('https://s4.anilist.co/a.jpg'), 'https://s4.anilist.co/a.jpg');
  assert.equal(posterUrl('http://example.com/a.jpg'), '');
  assert.equal(posterUrl(''), '');
});

test('images need a public host', () => {
  const hosts = ['127.0.0.1', '127.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1', '0.0.0.0',
    'localhost', 'app.localhost', 'localhost.', '[::1]', '[fd00::1]', '[fe80::1]', '[::ffff:10.0.0.1]', '[2001:db8::1]', 'user:pw@example.com'];
  for (const host of hosts) assert.equal(posterUrl(`https://${host}/a.jpg`), '', host);
  for (const host of ['8.8.8.8', '172.32.0.1', '192.0.1.1', '[2606:4700::1111]', 'localhost.example.com', 'media.kitsu.app']) {
    assert.equal(posterUrl(`https://${host}/a.jpg`), `https://${host}/a.jpg`);
  }
});

test('poster sources prefer the largest usable cover and keep a distinct fallback', () => {
  const full = 'https://s4.anilist.co/cover/large/series.jpg';
  const small = 'https://s4.anilist.co/cover/medium/series.jpg';
  const schedule = 'https://example.com/series.jpg';
  assert.deepEqual(posterSources(full, small, '/series.jpg'), { imageUrl: full, fallbackImageUrl: small });
  assert.deepEqual(posterSources(full, full, schedule), { imageUrl: full, fallbackImageUrl: schedule });
  assert.deepEqual(posterSources(undefined, 'http://example.org/a.jpg', '/series.jpg', schedule), {
    imageUrl: schedule, fallbackImageUrl: undefined
  });
  assert.deepEqual(posterSources('  ', small), { imageUrl: small, fallbackImageUrl: undefined });
  assert.deepEqual(posterSources(), { imageUrl: '', fallbackImageUrl: undefined });
});

test('scoreHue runs from red at 20 to green at 90 and clamps outside', () => {
  assert.equal(scoreHue(20), 25);
  assert.equal(scoreHue(90), 145);
  assert.equal(scoreHue(55), 85);
  assert.equal(scoreHue(0), 25);
  assert.equal(scoreHue(100), 145);
});

test('only the movie format replaces the episode number in playback labels', () => {
  for (const episode of ['1', '01']) {
    assert.deepEqual(releaseLabels('MOVIE', episode), { heading: 'Movie', subject: 'movie' });
  }
  for (const format of ['TV', 'OVA', 'SPECIAL', undefined]) {
    assert.deepEqual(releaseLabels(format, '01'), { heading: 'Episode 01', subject: 'episode 01' });
  }
});

test('presentation helpers share one label and entity behavior', () => {
  assert.equal(metadataLabel('TV'), 'TV');
  assert.equal(metadataLabel('OVA'), 'OVA');
  assert.equal(metadataLabel('TV_SHORT'), 'Tv Short');
  assert.equal(metadataLabel('NOT_YET_RELEASED'), 'Not Yet Released');
  assert.equal(decodeEntities('Fate &amp; Stay &#039;Night&#39; &#x41;'), "Fate & Stay 'Night' A");
  assert.equal(decodeEntities('Wait&hellip; &ldquo;Hero&rdquo; &mdash; &unknown;'), 'Wait\u2026 \u201cHero\u201d \u2014 &unknown;');
  assert.equal(seasonLabel('FALL'), 'Fall');
  assert.ok(seasonOrdinal('WINTER', 2027) > seasonOrdinal('FALL', 2026));
});

test('trailerLinks builds watch and embed URLs per site', () => {
  const youtube = trailerLinks({ id: 'abc', site: 'YouTube' }, 'https://app.test');
  assert.equal(youtube.watchUrl, 'https://www.youtube.com/watch?v=abc');
  assert.match(youtube.embedUrl, /^https:\/\/www\.youtube\.com\/embed\/abc\?rel=0&playsinline=1&origin=/);
  assert.equal(trailerLinks({ id: 'abc', site: 'youtube' }, 'tauri://localhost').embedUrl.includes('origin'), false);
  assert.deepEqual(trailerLinks({ id: 'x1', site: 'dailymotion' }), {
    watchUrl: 'https://www.dailymotion.com/video/x1',
    embedUrl: 'https://www.dailymotion.com/embed/video/x1'
  });
  assert.deepEqual(trailerLinks({ id: '', site: 'youtube' }), { watchUrl: '', embedUrl: '' });
  assert.deepEqual(trailerLinks(undefined), { watchUrl: '', embedUrl: '' });
});

test('preferredDownload and scheduledProvider pick the expected entries', () => {
  const release = { downloads: [{ res: '480' }, { res: '1080' }, { res: '720' }] } as never;
  assert.equal(preferredDownload(release, '720')?.res, '720');
  assert.equal(preferredDownload({ downloads: [{ res: '480' }, { res: '1080' }] } as never, '720')?.res, '1080');
  const schedule = { schedule: { Monday: [], Friday: [{ page: 'show', title: 'S', time: '10:00', image_url: '' }] } } as never;
  assert.equal(scheduledProvider('show', schedule)?.day, 'Friday');
  assert.equal(scheduledProvider('none', schedule), undefined);
  assert.equal(scheduledProvider('show', null), undefined);
  assert.equal(scheduledProvider('show', { schedule: { Monday: {}, Tuesday: [null] } } as never), undefined);
});

test('search query validation counts UTF-8 bytes and rejects controls like the backend', () => {
  const japanese = 'あ'.repeat(60);
  assert.equal(japanese.length, 60);
  assert.equal(validSearchQuery(japanese), false);
  assert.equal(validSearchQuery('あ'.repeat(53)), true);
  assert.equal(validCatalogRequest({ kind: 'search', query: 'あ'.repeat(54) }), false);
  assert.equal(validSearchQuery(' a '), false);
  assert.equal(validSearchQuery('ab\u0085'), false);
  assert.equal(validSearchQuery('ab\u0007c'), false);
  assert.equal(validSearchQuery('  ab  '), true);
});

test('matching repeated lookups against one provider list stays identical', () => {
  const providers = [{ title: 'Magic Knights', page: 'magic-knights' }, { title: 'Other', page: 'other' }];
  const show = { id: 1, title: { romaji: 'Magic Knights' } };
  const first = matchArchiveSeason([show], providers, {});
  const second = matchArchiveSeason([show], providers, {});
  assert.deepEqual([...first], [...second]);
  assert.equal(first.get(1)?.provider.page, 'magic-knights');
});
