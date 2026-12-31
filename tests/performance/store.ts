import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { summarizeAll, type Report, type Samples } from './report.ts';

const root = resolve(import.meta.dirname, '../..');
const folder = join(root, 'artifacts', 'performance');

export type Measurement = Pick<Report, 'kind' | 'environment' | 'notes' | 'details'> & { samples: Samples };

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();

function reportFile(label: string): string {
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(label)) throw new Error('Use letters, digits, dots and dashes for a label.');
  return join(folder, `${label}.json`);
}

export function newReportFile(label: string): string {
  const file = reportFile(label);
  if (existsSync(file)) throw new Error(`${file} already exists. Choose another label.`);
  return file;
}

export function readReport(label: string): Report {
  const file = reportFile(label);
  if (!existsSync(file)) throw new Error(`No measurement found at ${file}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function saveReport(label: string, { samples, details, ...measurement }: Measurement): Report {
  const file = newReportFile(label);
  const changedFiles = git('status', '--porcelain').split('\n').filter(Boolean).map(line => line.slice(3));
  const report: Report = {
    label, ...measurement, createdAt: new Date().toISOString(),
    commit: git('rev-parse', 'HEAD'), dirty: changedFiles.length > 0, changedFiles,
    metrics: summarizeAll(samples), details
  };
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  return report;
}
