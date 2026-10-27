// Build paste-ready presets for each tool from its base config + lockdown rule,
// using the same engine as the browser tool.
import { lockServer, toCodexToml } from './assets/lockdown.js';

export function serverKey(t) {
  return t.preset_key || t.slug.replace(/-mcp-server$|-mcp$|-server$/, '').replace(/^mcp-(server-)?/, '').replace(/-(legacy|azure|alexei-led)$/, '') || t.slug;
}

// Claude Code expands ${VAR}; Cursor documents ${env:VAR}.
const toCursorVars = v => JSON.parse(JSON.stringify(v).replace(/\$\{(?!env:)([A-Za-z0-9_]+)\}/g, '${env:$1}'));

export function buildPreset(t, rules) {
  if (!t.base_config || t.status === 'deprecated' || t.status === 'archived') return null;
  const key = serverKey(t);
  const { entry, result } = lockServer(key, t.base_config, rules);
  const locked = ['locked', 'already', 'readonly'].includes(result.status);
  const claude = { mcpServers: { [key]: entry } };
  const claudeSettings = locked
    ? null
    : { permissions: { ask: [`mcp__${key}`] } };
  return {
    key, locked, status: result.status, changes: result.ctx.changes, warnings: result.ctx.warnings.filter(w => !w.startsWith('Credential:') && !w.startsWith('No known read-only switch')),
    files: result.ctx.files,
    claude: JSON.stringify(claude, null, 2),
    claudeSettings: claudeSettings && JSON.stringify(claudeSettings, null, 2),
    codex: toCodexToml({ [key]: entry }).split('\n').filter(l => !/^# (~\/|default_tools)/.test(l)).join('\n').trim()
      .replace(/^default_tools_approval_mode = "writes"$/m, `default_tools_approval_mode = "${locked ? 'writes' : 'prompt'}"`),
    cursor: JSON.stringify({ mcpServers: { [key]: toCursorVars(entry) } }, null, 2)
  };
}
