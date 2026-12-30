import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inspectSource, METHOD_LIMIT } from './limits.mjs';

const roots = [
  'src', 'tests', 'scripts', 'svelte.config.js', 'vite.config.ts',
  'src-tauri/src', 'src-tauri/build.rs', 'src-tauri/mobile/src', 'src-tauri/mobile/build.rs',
  'src-tauri/mobile/android/src', 'src-tauri/mobile/android/build.gradle.kts', 'src-tauri/mobile/toolchain.gradle'
];

function requestedSources(path) {
  const projectPath = relative(process.cwd(), path).replaceAll('\\', '/');
  if (!projectPath) return roots;
  const subset = roots.filter(root => root.startsWith(`${projectPath}/`));
  return subset.length ? subset : [projectPath];
}

function sources(path) {
  if (statSync(path).isFile()) return /\.(ts|mjs|js|svelte|rs|kt|kts|ps1|sh|css|html|gradle)$/.test(path) ? [path] : [];
  return readdirSync(path, { withFileTypes: true })
    .filter(entry => !entry.isSymbolicLink())
    .flatMap(entry => sources(`${path}/${entry.name}`));
}

function checkPowerShell(files) {
  const paths = files.filter(path => path.endsWith('.ps1'));
  if (!paths.length) return [];
  const script = join(import.meta.dirname, 'powershell.ps1');
  const args = ['-NoProfile', '-NonInteractive', '-File', script, String(METHOD_LIMIT), ...paths];
  return execFileSync('pwsh', args, { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
}

const paths = process.argv.slice(2).flatMap(requestedSources);
const files = [...new Set((paths.length ? paths : roots).flatMap(sources))];
const issues = files.flatMap(file => inspectSource(file, readFileSync(file, 'utf8')));
issues.push(...checkPowerShell(files));
for (const issue of issues) console.error(issue);
console.log(`Architecture checked ${files.length} files, ${issues.length} issues`);
if (issues.length) process.exitCode = 1;
