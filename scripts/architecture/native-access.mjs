const client = 'src/lib/player/mpv/client.ts';
const formats = new Map([['path', 'string'], ['paused-for-cache', 'flag'], ['time-pos', 'double']]);

function literal(node) {
  return node?.kind() === 'string' ? node.text().slice(1, -1) : null;
}

function checkRead(call, path, report) {
  const callee = call.field('function');
  if (callee?.field('property')?.text() !== 'getProperty') return;
  const line = call.range().start.line + 1;
  if (path !== client) return report(line, 'Route native property reads through MpvCommands');
  const args = call.field('arguments')?.children().filter(child => child.isNamed()) ?? [];
  const [name, format] = args.map(literal);
  if (!formats.has(name) || formats.get(name) !== format) {
    report(line, 'Unsafe mpv getter or format. Use observations for node values');
  }
}

function checkImport(statement, path, report) {
  const source = literal(statement.field('source'));
  const line = statement.range().start.line + 1;
  if (source === '@tauri-apps/api/core' && path !== 'src/lib/backend/invoke.ts') {
    const direct = statement.find({ rule: { kind: 'import_specifier', regex: '^invoke( |$)' } });
    if (direct || statement.find({ rule: { kind: 'namespace_import' } })) report(line, 'Use callBackend for IPC');
  }
  if (source !== 'tauri-plugin-libmpv-api' || /^import\s+type\b/.test(statement.text())) return;
  if (path !== 'src/lib/app/playback/episode-engine.svelte.ts') {
    report(line, 'Inject the native player through EpisodeEngine');
  }
}

export function checkNativeAccess(root, path, offset, report) {
  if (!path.startsWith('src/')) return;
  const atLine = (line, reason) => report(offset + line, reason);
  for (const statement of root.findAll({ rule: { kind: 'import_statement' } })) checkImport(statement, path, atLine);
  for (const call of root.findAll({ rule: { kind: 'call_expression' } })) checkRead(call, path, atLine);
}
