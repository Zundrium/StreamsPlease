import { checkNativeAccess } from './native-access.mjs';
import { parse as parseComponent } from 'svelte/compiler';
import { parse, registerDynamicLanguage } from '@ast-grep/napi';
import rust from '@ast-grep/lang-rust';
import kotlin from '@ast-grep/lang-kotlin';

registerDynamicLanguage({ rust, kotlin });

export const FILE_LIMIT = 800;
export const METHOD_LIMIT = 15;

const languages = {
  rs: ['rust', ['function_item', 'closure_expression']],
  kt: ['kotlin', [
    'function_declaration', 'secondary_constructor', 'getter', 'setter',
    'anonymous_function', 'anonymous_initializer', 'lambda_literal'
  ]],
  ts: ['TypeScript', [
    'function_declaration', 'method_definition', 'function_expression', 'arrow_function',
    'generator_function_declaration', 'generator_function'
  ]]
};

function symbolName(node) {
  const name = node.field('name') ?? node.parent()?.field('name') ?? node.parent()?.field('key');
  return name?.text() ?? node.text().split('\n')[0].trim().slice(0, 60);
}

function checkFunctions(code, path, offset, report) {
  const extension = path.split('.').at(-1);
  const [language, kinds] = languages[extension === 'kts' ? 'kt' : extension] ?? languages.ts;
  const root = parse(language, code).root();
  if (language === 'TypeScript') checkNativeAccess(root, path, offset, report);
  const functions = root.findAll({ rule: { any: kinds.map(kind => ({ kind })) } });
  for (const fn of functions) {
    const { start, end } = fn.range();
    const length = end.line - start.line + 1;
    if (length <= METHOD_LIMIT) continue;
    report(offset + start.line + 1, `${symbolName(fn)} spans ${length} lines (max ${METHOD_LIMIT})`);
  }
}

function visitMarkup(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach(child => visitMarkup(child, visit));
  visit(node);
  for (const [key, child] of Object.entries(node)) {
    if (key !== 'metadata' && key !== 'loc') visitMarkup(child, visit);
  }
}

function checkComponent(path, source, report) {
  const { module, instance, fragment } = parseComponent(source, { modern: true, filename: path });
  const line = index => source.slice(0, index).split('\n').length;
  for (const script of [module, instance]) {
    if (!script) continue;
    const { start, end } = script.content;
    checkFunctions(source.slice(start, end), path, line(start) - 1, report);
  }
  visitMarkup(fragment, node => {
    if (node.type === 'RegularElement' && node.name === 'button' && path !== 'src/lib/ui/button/button.svelte') {
      report(line(node.start), 'Use Button from $lib/ui/button');
    }
    if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') checkInline(node, line, report);
  });
}

function checkInline(node, line, report) {
  const length = line(node.end) - line(node.start) + 1;
  if (length > METHOD_LIMIT) report(line(node.start), `Inline callback spans ${length} lines (max ${METHOD_LIMIT})`);
}

export function inspectSource(path, source) {
  const problems = [];
  const report = (line, reason) => problems.push(`${path}:${line} ${reason}`);
  const lines = source.split('\n').length - Number(source.endsWith('\n'));
  if (lines > FILE_LIMIT) report(1, `File has ${lines} lines (max ${FILE_LIMIT})`);
  if (path.endsWith('.svelte')) checkComponent(path, source, report);
  else if (/\.(ts|js|mjs|rs|kt|kts)$/.test(path)) checkFunctions(source, path, 0, report);
  return problems;
}
