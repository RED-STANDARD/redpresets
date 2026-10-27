// REDPresets lockdown engine. Pure functions, no dependencies.
// Runs in the browser (lockdown page), in Node (build presets) and in tests.
// Nothing here makes network requests.

/** Strip line and block comments and trailing commas so JSONC configs parse. */
export function stripJsonc(text) {
  let out = '', i = 0, inStr = false, q = '';
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n ?? ''; i += 2; continue; }
      if (c === q) inStr = false;
      i++; continue;
    }
    if (c === '"') { inStr = true; q = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** Parse an MCP config. Supports {mcpServers:{}} (Claude Code, Cursor, Claude Desktop),
 *  {servers:{}} (VS Code) and a bare map of servers. */
export function parseConfig(text) {
  if (!text || !text.trim()) throw new Error('Paste an mcp.json first.');
  let root;
  try { root = JSON.parse(stripJsonc(text)); }
  catch (e) { throw new Error('That is not valid JSON: ' + e.message); }
  if (!root || typeof root !== 'object' || Array.isArray(root)) throw new Error('Expected a JSON object.');
  let key = null;
  if (root.mcpServers && typeof root.mcpServers === 'object') key = 'mcpServers';
  else if (root.servers && typeof root.servers === 'object') key = 'servers';
  const servers = key ? root[key] : root;
  const ok = Object.values(servers).every(v => v && typeof v === 'object' && ('command' in v || 'url' in v || 'serverUrl' in v || 'httpUrl' in v));
  if (!key && !ok) throw new Error('No "mcpServers" or "servers" object found.');
  return { root, key, servers };
}

export function transportOf(entry) {
  if (entry.url || entry.serverUrl || entry.httpUrl) return 'http';
  const cmd = basename(entry.command || '');
  if ((cmd === 'docker' || cmd === 'podman') && (entry.args || [])[0] === 'run') return 'docker';
  return 'stdio';
}

function basename(p) { return String(p).split(/[\\/]/).pop().toLowerCase(); }

export function haystack(entry) {
  return [entry.command || '', ...(entry.args || []), entry.url || '', entry.serverUrl || '', entry.httpUrl || '']
    .join(' ').toLowerCase();
}

/** Find the most specific rule for a server entry. Lower priority number wins. */
export function identify(entry, rules) {
  const h = haystack(entry);
  const hits = rules.filter(r => r.match.some(p => new RegExp(p, 'i').test(h)));
  hits.sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
  return hits[0] || null;
}

function cmpVersion(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

// For `docker run`, flags before the image belong to docker; after it, to the server.
function dockerImageIndex(args) {
  const valued = new Set(['-e', '--env', '-v', '--volume', '--name', '--network', '--env-file', '-p', '--publish', '-u', '--user', '-w', '--workdir', '--entrypoint', '--platform', '--mount', '-l', '--label', '--cpus', '-m', '--memory', '--pull', '--add-host']);
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (valued.has(a)) { i++; continue; }
    if (a.startsWith('-')) continue;
    return i;
  }
  return -1;
}

function argMatches(arg, name) { return arg === name || arg.startsWith(name + '='); }

function applyAction(entry, action, ctx) {
  const t = ctx.transport;
  if (action.when && action.when !== t) return;
  const args = entry.args = entry.args ? [...entry.args] : [];
  switch (action.type) {
    case 'append_arg': {
      if (t === 'http') return;
      const name = action.arg.split('=')[0];
      const prefix = action.replace_prefix;
      const existing = args.findIndex(a => a === action.arg);
      if (prefix) {
        for (let i = args.length - 1; i >= 0; i--) {
          if (args[i] === action.arg) continue;
          if (args[i] === prefix) { ctx.changes.push(`Removed ${args[i]} ${args[i + 1] ?? ''}`.trim()); args.splice(i, 2); }
          else if (args[i].startsWith(prefix + '=')) { ctx.changes.push(`Removed ${args[i]}`); args.splice(i, 1); }
        }
      }
      if (existing >= 0 || args.some(a => a === action.arg)) { ctx.already.push(`${action.arg} already set`); break; }
      if (!prefix && args.some(a => argMatches(a, name) && a !== action.arg)) {
        const i = args.findIndex(a => argMatches(a, name));
        ctx.changes.push(`Replaced ${args[i]} with ${action.arg}`); args[i] = action.arg; break;
      }
      args.push(action.arg); ctx.changes.push(`Added ${action.arg}`);
      break;
    }
    case 'set_flag_value': {
      if (t === 'http') return;
      const { flag, value } = action;
      const i = args.findIndex(a => argMatches(a, flag));
      if (i < 0) { args.push(flag, value); ctx.changes.push(`Added ${flag} ${value}`); break; }
      if (args[i] === flag) {
        if (args[i + 1] === value) { ctx.already.push(`${flag} ${value} already set`); break; }
        ctx.changes.push(`Changed ${flag} ${args[i + 1]} → ${value}`); args[i + 1] = value;
      } else {
        if (args[i] === `${flag}=${value}`) { ctx.already.push(`${flag}=${value} already set`); break; }
        ctx.changes.push(`Changed ${args[i]} → ${flag}=${value}`); args[i] = `${flag}=${value}`;
      }
      break;
    }
    case 'remove_args': {
      for (const name of action.args) {
        for (let i = args.length - 1; i >= 0; i--) {
          if (argMatches(args[i], name) || args[i] === name) {
            const takesValue = args[i] === name && action.with_value;
            ctx.changes.push(`Removed ${args[i]}`);
            args.splice(i, takesValue ? 2 : 1);
          }
        }
      }
      break;
    }
    case 'set_env': {
      if (t === 'http') return;
      entry.env = { ...(entry.env || {}) };
      for (const [k, v] of Object.entries(action.env)) {
        if (entry.env[k] === v) ctx.already.push(`${k}=${v} already set`);
        else { ctx.changes.push(entry.env[k] !== undefined ? `Changed ${k}=${entry.env[k]} → ${v}` : `Set ${k}=${v}`); entry.env[k] = v; }
        if (t === 'docker') {
          const img = dockerImageIndex(args);
          const before = img < 0 ? args : args.slice(0, img);
          const passed = before.some((a, i) => (a === '-e' || a === '--env') && (before[i + 1] === k || before[i + 1]?.startsWith(k + '=')));
          if (!passed) {
            const at = img < 0 ? args.length : img;
            args.splice(at, 0, '-e', k);
            ctx.changes.push(`Passed ${k} into the container (-e ${k})`);
          }
        }
      }
      break;
    }
    case 'remove_env': {
      for (const k of action.keys) {
        if (entry.env && k in entry.env) { ctx.changes.push(`Removed env ${k}`); const e = { ...entry.env }; delete e[k]; entry.env = e; }
        if (t === 'docker') {
          for (let i = args.length - 2; i >= 0; i--) {
            if ((args[i] === '-e' || args[i] === '--env') && (args[i + 1] === k || args[i + 1].startsWith(k + '='))) { args.splice(i, 2); ctx.changes.push(`Removed -e ${k}`); }
          }
        }
      }
      break;
    }
    case 'set_header': {
      if (t !== 'http') return;
      entry.headers = { ...(entry.headers || {}) };
      if (entry.headers[action.header] === action.value) ctx.already.push(`${action.header} already set`);
      else { entry.headers[action.header] = action.value; ctx.changes.push(`Added header ${action.header}: ${action.value}`); }
      break;
    }
    case 'toml_config': {
      if (t === 'http') return;
      const has = args.some(a => argMatches(a, action.flag));
      if (has) ctx.warnings.push(`Already uses ${action.flag}. Add these lines to that file:\n${action.snippet}`);
      else { args.push(action.flag, action.path); ctx.changes.push(`Added ${action.flag} ${action.path}`); }
      ctx.files.push({ path: action.path, content: action.snippet, note: has ? 'merge into your existing config file' : 'create next to your mcp.json (or use an absolute path)' });
      break;
    }
    default: throw new Error('Unknown action ' + action.type);
  }
  if (entry.args && entry.args.length === 0 && !ctx.hadArgs) delete entry.args;
}

/**
 * Lock down one server entry. Returns {entry, result}.
 * result.status: locked | already | readonly | no-readonly | unknown | deprecated
 */
export function lockServer(name, original, rules) {
  const entry = JSON.parse(JSON.stringify(original));
  const transport = transportOf(entry);
  const rule = identify(entry, rules);
  const ctx = { transport, changes: [], already: [], warnings: [], files: [], hadArgs: Array.isArray(original.args) };
  const result = { name, transport, tool: rule ? { slug: rule.slug, name: rule.name, default_class: rule.default_class, flags: rule.flags || [] } : null, ctx };
  if (!rule) {
    result.status = 'unknown';
    ctx.warnings.push('Not in our directory. We cannot tell whether it can write. Check its docs for a read-only mode and use a read-only credential.');
    return { entry, result };
  }
  if (rule.status === 'deprecated' || rule.status === 'archived') {
    result.status = 'deprecated';
    ctx.warnings.push(`${rule.name} is ${rule.status}. ${rule.superseded_by ? 'Replace it with ' + rule.superseded_by.label + '.' : 'Remove it.'}`);
    return { entry, result };
  }
  const actions = (rule.actions || []).filter(a => !a.when || a.when === transport);
  for (const a of actions) applyAction(entry, a, ctx);
  if (rule.min_version) {
    const m = haystack(entry).match(new RegExp(rule.min_version.package.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '@(\\d+\\.\\d+\\.\\d+)'));
    if (m && cmpVersion(m[1], rule.min_version.version) < 0) ctx.warnings.push(`Pinned to ${m[1]}. Upgrade to ${rule.min_version.version} or later — ${rule.min_version.reason}`);
    else if (!m) ctx.warnings.push(`Make sure you run ${rule.min_version.version} or later — ${rule.min_version.reason}`);
  }
  const hasReadMode = rule.actions && rule.actions.length > 0;
  if (hasReadMode && actions.length === 0) {
    result.status = 'no-readonly';
    ctx.warnings.push(`We know a read-only setting for ${rule.name}, but not for the ${transport} way you run it. ${rule.readonly_summary || ''}`.trim());
  } else if (hasReadMode) {
    result.status = ctx.changes.length ? 'locked' : 'already';
  } else if (rule.default_class === 'read' && ['by-design', 'default'].includes(rule.readonly_mode)) {
    result.status = 'readonly';
  } else {
    result.status = 'no-readonly';
    ctx.warnings.push(`No known read-only switch for ${rule.name}. ${rule.readonly_summary || ''}`.trim());
  }
  if (rule.credential) ctx.warnings.push('Credential: ' + rule.credential);
  return { entry, result };
}

const TOML_BARE = /^[A-Za-z0-9_-]+$/;
const tk = k => TOML_BARE.test(k) ? k : JSON.stringify(k);
const tv = v => Array.isArray(v) ? `[${v.map(x => JSON.stringify(String(x))).join(', ')}]` : JSON.stringify(String(v));

/** Codex config.toml for the given servers (developers.openai.com/codex/mcp). */
export function toCodexToml(servers) {
  const out = ['# ~/.codex/config.toml or .codex/config.toml (trusted projects)', '# default_tools_approval_mode = "writes" asks before running tools not marked read-only.', ''];
  for (const [name, e] of Object.entries(servers)) {
    const base = `mcp_servers.${tk(name)}`;
    out.push(`[${base}]`);
    const url = e.url || e.serverUrl || e.httpUrl;
    const headers = { ...(e.headers || {}) };
    if (url) {
      out.push(`url = ${tv(url)}`);
      const auth = Object.keys(headers).find(k => k.toLowerCase() === 'authorization');
      const m = auth && String(headers[auth]).match(/\$\{?(?:env:)?([A-Za-z0-9_]+)\}?/);
      if (m) { out.push(`bearer_token_env_var = ${tv(m[1])}`); delete headers[auth]; }
    } else {
      out.push(`command = ${tv(e.command)}`);
      if (e.args && e.args.length) out.push(`args = ${tv(e.args)}`);
    }
    // Placeholders like ${VAR} are forwarded from Codex's environment via env_vars
    // instead of being written as literal strings.
    const literal = {}, forward = [], notes = [];
    for (const [k, v] of Object.entries(url ? {} : (e.env || {}))) {
      const m = String(v).match(/^\$\{(?:env:)?([A-Za-z0-9_]+)\}$/);
      if (!m) literal[k] = v;
      else { forward.push(k); if (m[1] !== k) notes.push(`# export ${k} (your mcp.json read it from \${${m[1]}})`); }
    }
    if (forward.length) out.push(...notes, `env_vars = ${tv(forward)}`);
    if (e.disabled === true) out.push('enabled = false');
    out.push('default_tools_approval_mode = "writes"');
    if (Object.keys(literal).length) {
      out.push('', `[${base}.env]`);
      for (const [k, v] of Object.entries(literal)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    if (url && Object.keys(headers).length) {
      out.push('', `[${base}.http_headers]`);
      for (const [k, v] of Object.entries(headers)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    out.push('');
  }
  return out.join('\n');
}

/** Claude Code .claude/settings.json deny rules for servers we could not lock. */
export function claudeDeny(results) {
  const deny = results.filter(r => ['no-readonly', 'unknown', 'deprecated'].includes(r.status)).map(r => `mcp__${r.name}`);
  return { permissions: { deny } };
}

/** Lock down a whole pasted config. */
export function lockdown(text, rules) {
  const { root, key, servers } = parseConfig(text);
  const lockedServers = {};
  const results = [];
  for (const [name, entry] of Object.entries(servers)) {
    if (entry && entry.disabled === true) { lockedServers[name] = entry; results.push({ name, status: 'disabled', transport: transportOf(entry), tool: null, ctx: { changes: [], already: [], warnings: ['Disabled in your config — left as is.'], files: [] } }); continue; }
    const { entry: locked, result } = lockServer(name, entry, rules);
    lockedServers[name] = locked;
    results.push(result);
  }
  const output = key ? { ...root, [key]: lockedServers } : lockedServers;
  const counts = results.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
  return {
    output, outputText: JSON.stringify(output, null, 2) + '\n', results, counts,
    codexToml: toCodexToml(lockedServers),
    claudeSettings: claudeDeny(results),
    files: results.flatMap(r => r.ctx.files)
  };
}

/** Build the rule list from directory tool records. */
export function rulesFromTools(tools) {
  return tools.filter(t => t.lockdown).map(t => ({
    slug: t.slug, name: t.name, status: t.status, superseded_by: t.superseded_by,
    default_class: t.labels.default_class, flags: t.labels.flags,
    readonly_mode: t.readonly.mode, readonly_summary: t.readonly.summary.replace(/`/g, ''),
    credential: t.credential_layer.replace(/`/g, ''),
    priority: t.lockdown.priority, match: t.lockdown.match, actions: t.lockdown.actions, min_version: t.lockdown.min_version || null
  }));
}
