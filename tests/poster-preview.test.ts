import assert from 'node:assert/strict';
import test from 'node:test';
import { posterPreview } from '../src/lib/catalog/poster-preview.ts';

test('poster preview keeps genre order, decodes entities and shows only two sentences', () => {
  assert.deepEqual(posterPreview({
    genres: [' Action ', 'Sci-Fi', 'Action', '  ', 'Slice of Life'],
    description: 'Dr. Sato pilots the <i>South Wind</i>.<br><br>Can it fly 3.5 km &amp; return? The answer is yes.'
  }), { genres: ['Action', 'Sci-Fi', 'Slice of Life'], summary: 'Dr. Sato pilots the South Wind. Can it fly 3.5 km & return?' });
});

test('poster preview handles quotes, non-Latin punctuation and a short description', () => {
  assert.equal(posterPreview({ description: '“Look!” A door opens. No one steps out.' })?.summary, '“Look!” A door opens.');
  assert.equal(posterPreview({ description: '「本当？」少女は笑う。三行目。' })?.summary, '「本当？」少女は笑う。');
  assert.equal(posterPreview({ description: 'Just one line' })?.summary, 'Just one line');
});

test('poster preview drops source credits, spoilers and provider markup', () => {
  assert.equal(posterPreview({ description: '<b>**Akira**</b> meets [a friend](https://example.com). ~!They fight.!~ (Source: Studio)' })?.summary, 'Akira meets a friend.');
  assert.equal(posterPreview({ description: 'An &lt;i&gt;old&lt;/i&gt; movie. [Written by MAL Rewrite]' })?.summary, 'An old movie.');
});

test('a genre or a synopsis alone is enough for a preview, but blank metadata keeps the cover', () => {
  assert.deepEqual(posterPreview({ genres: ['Comedy'] }), { genres: ['Comedy'], summary: '' });
  assert.deepEqual(posterPreview({ description: 'Hello!' }), { genres: [], summary: 'Hello!' });
  assert.equal(posterPreview({ genres: [' '], description: '<br />&nbsp;' }), undefined);
  assert.equal(posterPreview({}), undefined);
});
