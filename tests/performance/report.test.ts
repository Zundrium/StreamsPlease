import assert from 'node:assert/strict';
import test from 'node:test';
import { change, comparisonTable, summarize, summarizeAll, type Report } from './report.ts';

function report(label: string, values: number[], kind = 'browser'): Report {
  return {
    label, kind, createdAt: '', commit: 'abcdef123', dirty: false, changedFiles: [], environment: {}, notes: [],
    metrics: summarizeAll({ key: { unit: 'ms', values } })
  };
}

test('a summary uses the slow end of the samples for p95 and worst', () => {
  const values = Array.from({ length: 20 }, (_, index) => 20 - index);
  const { median, p95, worst } = summarize({ unit: 'ms', values });
  assert.deepEqual({ median, p95, worst }, { median: 10.5, p95: 19, worst: 20 });
  assert.equal(summarize({ unit: 'fps', values, better: 'higher' }).worst, 1);
  assert.equal(summarize({ unit: 'ms', values: [3, 1, 2] }).median, 2);
  assert.throws(() => summarize({ unit: 'ms', values: [] }));
  assert.throws(() => summarize({ unit: 'ms', values: [NaN] }));
});

test('a comparison shows the relative change and keeps metrics missing on one side', () => {
  assert.equal(change(0, 5), 'n/a');
  const after = report('after', [50]);
  after.metrics.added = summarize({ unit: 'ms', values: [7] });
  const table = comparisonTable(report('before', [100]), after);
  assert.match(table, /key +ms +100 +50 +-50\.0%/);
  assert.match(table, /added +ms +- +7 +-/);
  assert.throws(() => comparisonTable(report('before', [1]), report('after', [1], 'tv')), /Cannot compare/);
});
