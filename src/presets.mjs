// Build paste-ready presets for each tool from its base config + lockdown rule,
// using the same engine as the browser tool.
//   Claude Code: .mcp.json, "type": "http" on URL servers, ${VAR} expansion
//                (code.claude.com/docs/en/mcp)
//   Codex:       ~/.codex/config.toml [mcp_servers.<name>] (developers.openai.com/codex/mcp)
//   Cursor:      .cursor/mcp.json, "type": "stdio" on local servers, ${env:VAR}
//                interpolation (cursor.com/docs/mcp)
import { formatJson } from './assets/highlight.js';
import { lockServer, toCodexToml, claudeRule, isLocked, flagApplied, TOML_DIR_PLACEHOLDER } from './assets/lockdown.js';

export function serverKey(t) {
  return t.preset_key || t.slug.replace(/-mcp-server$|-mcp$|-server$/, '').replace(/^mcp-(server-)?/, '').replace(/-(legacy|azure|alexei-led)$/, '') || t.slug;
}

// Claude Code expands ${VAR} and ${VAR:-default}; Cursor documents ${env:VAR} only.
const toCursorVars = v => JSON.parse(JSON.stringify(v).replace(/\$\{(?!env:)([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}/g, '${env:$1}'));

function forClaude(entry) {
  if (entry.url && !entry.type) return { type: 'http', ...entry };
  return entry;
}

function forCursor(entry) {
  const { type, ...rest } = entry;
  // Cursor lists "type": "stdio" for local servers; its remote example has url + headers only.
  return toCursorVars(entry.url ? rest : { type: 'stdio', ...rest });
}

/** The config as the project documents it: our version floor pin removed, so the diff
 *  marks the pinned line as a change. */
function upstreamOf(t) {
  const pkg = t.lockdown?.min_version?.package;
  if (!pkg || !Array.isArray(t.base_config.args)) return t.base_config;
  return { ...t.base_config, args: t.base_config.args.map(a => a.startsWith(pkg + '@') ? pkg : a) };
}

export function buildPreset(t, rules, opts = {}) {
  if (!t.base_config || t.status === 'deprecated' || t.status === 'archived') return null;
  const upstream = upstreamOf(t);
  const key = serverKey(t);
  const { entry, result } = lockServer(key, t.base_config, rules);
  const cursorEntry = lockServer(key, t.base_config, rules, { client: 'cursor' }).entry;
  const locked = isLocked(result.status);
  const applied = flagApplied(result.status);
  // Only a read-only flag we set earns Codex "writes" and no Claude ask rule;
  // "documented as read-only" servers still ask.
  const claudeSettings = applied ? null : { permissions: { ask: [claudeRule(key)] } };
  const codexOf = e => toCodexToml({ [key]: e }, { modes: { [key]: applied ? 'writes' : 'prompt' }, date: opts.date })
    .split('\n').filter(l => !/^# (~\/|"writes")/.test(l)).join('\n').trim();
  return {
    key, locked, status: result.status, changes: result.ctx.changes,
    warnings: result.ctx.warnings.filter(w => !w.startsWith('Credential:') && !w.startsWith('No known read-only switch')),
    files: result.ctx.files,
    applied,
    claude: formatJson({ mcpServers: { [key]: forClaude(entry) } }),
    claudeBase: formatJson({ mcpServers: { [key]: forClaude(upstream) } }),
    claudeSettings: claudeSettings && formatJson(claudeSettings),
    codex: codexOf(entry),
    codexBase: codexOf(upstream),
    cursor: formatJson({ mcpServers: { [key]: forCursor(cursorEntry) } }),
    cursorBase: formatJson({ mcpServers: { [key]: forCursor(upstream) } }),
    needsAbsolutePath: JSON.stringify(entry).includes(TOML_DIR_PLACEHOLDER)
  };
}
