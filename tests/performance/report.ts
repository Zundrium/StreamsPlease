export type Samples = Record<string, { unit: string; values: number[]; better?: 'higher' }>;
export type Metric = {
  unit: string; median: number; p95: number; worst: number; better?: 'higher'; samples: number[];
};
export type Report = {
  label: string;
  kind: string;
  createdAt: string;
  commit: string;
  dirty: boolean;
  changedFiles: string[];
  environment: Record<string, unknown>;
  notes: string[];
  metrics: Record<string, Metric>;
  details?: unknown;
};

const round = (value: number) => Math.round(value * 100) / 100;

export function summarize({ unit, values, better }: Samples[string]): Metric {
  if (!values.length || !values.every(Number.isFinite)) throw new Error('A metric needs finite samples.');
  const sorted = values.toSorted((a, b) => better ? b - a : a - b);
  const middle = sorted.length / 2;
  const median = (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  return {
    unit, median: round(median), p95: round(p95), worst: round(sorted[sorted.length - 1]), better, samples: values.map(round)
  };
}

export function summarizeAll(samples: Samples): Report['metrics'] {
  return Object.fromEntries(Object.entries(samples).map(([name, sample]) => [name, summarize(sample)]));
}

export function change(before: number, after: number): string {
  if (before === after) return '0%';
  if (!before) return 'n/a';
  const percent = (after - before) / Math.abs(before) * 100;
  return `${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`;
}

function table(rows: string[][]): string {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)));
  const lines = rows.map(row => row.map((cell, column) =>
    column ? cell.padStart(widths[column]) : cell.padEnd(widths[column])).join('  '));
  lines.splice(1, 0, widths.map(width => '-'.repeat(width)).join('  '));
  return lines.join('\n');
}

export function reportTable(report: Report): string {
  const rows = Object.entries(report.metrics).map(([name, { unit, median, p95, worst, samples }]) =>
    [name, unit, ...[median, p95, worst, samples.length].map(String)]);
  return [
    `${report.label} · ${report.kind} · ${report.commit.slice(0, 7)}${report.dirty ? ' with local changes' : ''}`,
    table([['Metric', 'Unit', 'Median', 'p95', 'Worst', 'Samples'], ...rows]),
    ...report.notes.map(note => `* ${note}`)
  ].join('\n');
}

function comparedRow(name: string, before?: Metric, after?: Metric): string[] {
  const cells = (['median', 'worst'] as const).flatMap(key => [
    String(before?.[key] ?? '-'), String(after?.[key] ?? '-'), before && after ? change(before[key], after[key]) : '-'
  ]);
  return [name, (before ?? after)!.unit, ...cells];
}

export function comparisonTable(before: Report, after: Report): string {
  if (before.kind !== after.kind) throw new Error(`Cannot compare ${before.kind} with ${after.kind} measurements.`);
  const names = new Set([...Object.keys(before.metrics), ...Object.keys(after.metrics)]);
  const header = ['Metric', 'Unit', 'Median before', 'after', 'change', 'Worst before', 'after', 'change'];
  return [
    `${before.label} (${before.commit.slice(0, 7)}) → ${after.label} (${after.commit.slice(0, 7)})`,
    table([header, ...[...names].map(name => comparedRow(name, before.metrics[name], after.metrics[name]))])
  ].join('\n');
}
