import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { comparisonTable, reportTable } from './report.ts';
import { newReportFile, readReport, saveReport } from './store.ts';

const usage = `Use one of these commands:
  npm run measure -- <label>
  npm run measure -- --compare <before> <after>`;

function runTool(script: string, args: string[], env = {}) {
  execFileSync(process.execPath, [script, ...args], { stdio: 'inherit', env: { ...process.env, ...env } });
}

function measure(label: string) {
  newReportFile(label);
  runTool('node_modules/vite/bin/vite.js', ['build']);
  runTool('node_modules/@playwright/test/cli.js',
    ['test', '--config', 'tests/performance/playwright.config.ts'], { MEASURE_LABEL: label });
  console.log(reportTable(readReport(label)));
}

function importSamples(label: string, file: string) {
  console.log(reportTable(saveReport(label, JSON.parse(readFileSync(file, 'utf8')))));
}

function run() {
  const { values, positionals: [first, second, ...extra] } = parseArgs({
    allowPositionals: true, options: { compare: { type: 'boolean' }, check: { type: 'boolean' }, import: { type: 'string' } }
  });
  if (!first || extra.length || Boolean(values.compare) !== Boolean(second)) throw new Error(usage);
  if (values.compare) console.log(comparisonTable(readReport(first), readReport(second)));
  else if (values.check) newReportFile(first);
  else if (values.import) importSamples(first, values.import);
  else measure(first);
}

try {
  run();
} catch (reason) {
  console.error(reason instanceof Error ? reason.message : reason);
  process.exitCode = 1;
}
