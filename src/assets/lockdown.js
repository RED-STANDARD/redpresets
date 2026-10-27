// RED Presets lockdown engine. Pure functions, no dependencies.
// Runs in the browser (lockdown page), in Node (build presets) and in tests.
// Nothing here makes network requests.

export const MAX_INPUT = 2_000_000; // characters; larger pastes are rejected with a clear message

/** Strip line/block comments and trailing commas (outside strings) so JSONC configs parse. */
export function stripJsonc(text) {
  let out = '', i = 0;
  const len = text.length;
  while (i < len) {
    const c = text[i], n = text[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < len && text[j] !== '"') { if (text[j] === '\\') j++; j++; }
      out += text.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '/' && n === '/') { while (i < len && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Error('A /* comment is never closed.');
      i = end + 2; out += ' '; continue;
    }
    if (c === ',') {
      // Trailing comma: next significant char (skipping whitespace and comments) is } or ]
      let j = i + 1;
      for (;;) {
        while (j < len && /\s/.test(text[j])) j++;
        if (text[j] === '/' && text[j + 1] === '/') { while (j < len && text[j] !== '\n') j++; continue; }
        if (text[j] === '/' && text[j + 1] === '*') { const e = text.indexOf('*/', j + 2); j = e < 0 ? len : e + 2; continue; }
        break;
      }
      if (text[j] === '}' || text[j] === ']') { i++; continue; }
    }
    out += c; i++;
  }
  return out;
}

/** Find duplicate object keys (JSON.parse silently keeps the last one).
 *  Returns [{path, key}] where path is the list of parent keys. Expects comment-free JSON. */
export function findDuplicateKeys(json) {
  const dups = [];
  const stack = []; // {type:'{'|'[', keys:Set, key:string|null, expectKey:boolean}
  let i = 0;
  const len = json.length;
  const path = () => stack.slice(0, -1).map(f => f.key ?? '[]');
  while (i < len) {
    const c = json[i];
    if (c === '"') {
      let j = i + 1;
      while (j < len && json[j] !== '"') { if (json[j] === '\\') j++; j++; }
      const top = stack[stack.length - 1];
      if (top && top.type === '{' && top.expectKey) {
        let k; try { k = JSON.parse(json.slice(i, j + 1)); } catch { k = json.slice(i + 1, j); }
        if (top.keys.has(k)) dups.push({ path: path(), key: k });
        top.keys.add(k); top.key = k; top.expectKey = false;
      }
      i = j + 1; continue;
    }
    if (c === '{') stack.push({ type: '{', keys: new Set(), key: null, expectKey: true });
    else if (c === '[') stack.push({ type: '[', key: null });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') { const top = stack[stack.length - 1]; if (top && top.type === '{') top.expectKey = true; }
    i++;
  }
  return dups;
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const SERVER_KEYS = ['command', 'url', 'serverUrl', 'httpUrl'];
const looksLikeServer = v => isObj(v) && SERVER_KEYS.some(k => k in v);

/** Parse an MCP config. Supports {mcpServers:{}} (Claude Code, Cursor, Claude Desktop),
 *  {servers:{}} (VS Code) and a bare map of servers. */
export function parseConfig(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Paste an mcp.json first.');
  if (text.length > MAX_INPUT) throw new Error(`That config is ${(text.length / 1e6).toFixed(1)} MB. The limit is ${MAX_INPUT / 1e6} MB — paste just the MCP servers.`);
  const src = text.replace(/^\uFEFF/, '');
  let root, stripped;
  try { stripped = stripJsonc(src); root = JSON.parse(stripped); }
  catch (e) {
    if (/^\s*\[\s*mcp_servers\b/m.test(src) || /^\s*[A-Za-z0-9_]+\s*=\s*\S/m.test(src) && !/^\s*[{[]/.test(src)) {
      throw new Error('That looks like TOML (Codex config.toml). Paste a JSON mcp.json instead; we write the Codex TOML for you.');
    }
    throw new Error('That is not valid JSON: ' + e.message);
  }
  if (!isObj(root)) throw new Error('Expected a JSON object like {"mcpServers": {…}}.');
  let key = null;
  if ('mcpServers' in root) key = 'mcpServers';
  else if ('servers' in root) key = 'servers';
  if (key && !isObj(root[key])) throw new Error(`"${key}" must be an object that maps server names to configs.`);
  const servers = key ? root[key] : root;
  if (!key) {
    if (isObj(root.projects) && Object.values(root.projects).some(p => isObj(p?.mcpServers))) {
      throw new Error('This looks like ~/.claude.json. Paste just one "mcpServers" object from it (top level or under a project).');
    }
    const vals = Object.values(servers);
    if (!vals.length || !vals.every(looksLikeServer)) throw new Error('No "mcpServers" or "servers" object found.');
  }
  if (!Object.keys(servers).length) throw new Error(`"${key}" is empty — there are no servers to lock down.`);
  const prefix = key ? [key] : [];
  const duplicates = findDuplicateKeys(stripped)
    .filter(d => d.path.length === prefix.length && d.path.every((p, i) => p === prefix[i]))
    .map(d => d.key);
  return { root, key, servers, duplicates: [...new Set(duplicates)] };
}

const HTTP_TYPES = new Set(['http', 'streamable-http', 'streamablehttp', 'sse', 'ws']);

export function transportOf(entry) {
  if (!isObj(entry)) return 'invalid';
  const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
  if (entry.url || entry.serverUrl || entry.httpUrl || HTTP_TYPES.has(type)) return 'http';
  const cmd = basename(entry.command || '');
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  if ((cmd === 'docker' || cmd === 'podman') && args[0] === 'run') return 'docker';
  // npx mcp-remote <url> is a local proxy to a hosted server: server-side
  // switches are headers, passed as --header "Name: value".
  if (args.some(a => /(^|[\\/@])mcp-remote(@[^\s]*)?$/.test(a)) && args.some(a => /^https?:\/\//.test(a))) return 'proxy';
  return 'stdio';
}

function basename(p) { return String(p).split(/[\\/]/).pop().toLowerCase(); }

export function haystack(entry) {
  if (!isObj(entry)) return '';
  const args = Array.isArray(entry.args) ? entry.args : [];
  return [entry.command || '', ...args, entry.url || '', entry.serverUrl || '', entry.httpUrl || '']
    .map(String).join(' ').toLowerCase();
}

const reCache = new Map();
const re = p => { let r = reCache.get(p); if (!r) { r = new RegExp(p, 'i'); reCache.set(p, r); } return r; };

/** Find the most specific rule for a server entry. Lower priority number wins. */
export function identify(entry, rules) {
  const h = haystack(entry);
  if (!h.trim()) return null;
  const hits = rules.filter(r => r.match.some(p => re(p).test(h)));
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
const HEADER_ARG = /^\s*([A-Za-z0-9-]+)\s*:\s*(.*)$/;

/** Apply one rule action. Returns false when the action does not apply to this transport. */
function applyAction(entry, action, ctx) {
  const t = ctx.transport;
  if (action.when && !(action.when === t || (action.when === 'http' && t === 'proxy'))) return false;
  // Through mcp-remote only header switches reach the hosted server.
  if (t === 'proxy' && action.type !== 'set_header') return false;
  if (t === 'http' && action.type !== 'set_header') return false;
  if (t !== 'http' && t !== 'proxy' && action.type === 'set_header') return false;
  const args = entry.args = Array.isArray(entry.args) ? [...entry.args] : [];
  switch (action.type) {
    case 'append_arg': {
      const name = action.arg.split('=')[0];
      const prefix = action.replace_prefix;
      if (prefix) {
        for (let i = args.length - 1; i >= 0; i--) {
          if (args[i] === action.arg) continue;
          if (args[i] === prefix) {
            const v = args[i + 1] !== undefined && !String(args[i + 1]).startsWith('-');
            ctx.changes.push(`Removed ${args[i]}${v ? ' ' + args[i + 1] : ''}`); args.splice(i, v ? 2 : 1);
          } else if (args[i].startsWith(prefix + '=')) { ctx.changes.push(`Removed ${args[i]}`); args.splice(i, 1); }
        }
      }
      if (args.includes(action.arg)) { ctx.already.push(`${action.arg} already set`); break; }
      if (!prefix) {
        const i = args.findIndex(a => argMatches(a, name));
        if (i >= 0) { ctx.changes.push(`Replaced ${args[i]} with ${action.arg}`); args[i] = action.arg; break; }
      }
      args.push(action.arg); ctx.changes.push(`Added ${action.arg}`);
      break;
    }
    case 'set_flag_value': {
      const { flag, value } = action;
      const i = args.findIndex(a => argMatches(a, flag));
      if (i < 0) { args.push(flag, value); ctx.changes.push(`Added ${flag} ${value}`); break; }
      if (args[i] === flag) {
        if (args[i + 1] === value) ctx.already.push(`${flag} ${value} already set`);
        else if (args[i + 1] === undefined || String(args[i + 1]).startsWith('-')) { args.splice(i + 1, 0, value); ctx.changes.push(`Added ${value} after ${flag}`); }
        else { ctx.changes.push(`Changed ${flag} ${args[i + 1]} → ${value}`); args[i + 1] = value; }
      } else if (args[i] === `${flag}=${value}`) ctx.already.push(`${flag}=${value} already set`);
      else { ctx.changes.push(`Changed ${args[i]} → ${flag}=${value}`); args[i] = `${flag}=${value}`; }
      // Later copies of the flag would win in most CLI parsers: drop them.
      for (let j = args.length - 1; j > i + (args[i] === flag ? 1 : 0); j--) {
        if (argMatches(args[j], flag)) {
          const v = args[j] === flag && args[j + 1] !== undefined;
          ctx.changes.push(`Removed duplicate ${args[j]}${v ? ' ' + args[j + 1] : ''}`); args.splice(j, v ? 2 : 1);
        }
      }
      break;
    }
    case 'remove_args': {
      for (const name of action.args) {
        for (let i = args.length - 1; i >= 0; i--) {
          if (!argMatches(args[i], name)) continue;
          const takesValue = args[i] === name && action.with_value && args[i + 1] !== undefined && !String(args[i + 1]).startsWith('-');
          ctx.changes.push(`Removed ${args[i]}${takesValue ? ' ' + args[i + 1] : ''}`);
          args.splice(i, takesValue ? 2 : 1);
        }
      }
      break;
    }
    case 'set_env': {
      entry.env = { ...(isObj(entry.env) ? entry.env : {}) };
      for (const [k, v] of Object.entries(action.env)) {
        if (entry.env[k] === v) ctx.already.push(`${k}=${v} already set`);
        else { ctx.changes.push(entry.env[k] !== undefined ? `Changed ${k}=${entry.env[k]} → ${v}` : `Set ${k}=${v}`); entry.env[k] = v; }
        if (t === 'docker') {
          const img = dockerImageIndex(args);
          const before = img < 0 ? args : args.slice(0, img);
          // An inline -e K=other would override the env passthrough: fix it in place.
          const inline = before.findIndex((a, i) => (a === '-e' || a === '--env') && before[i + 1]?.startsWith(k + '='));
          if (inline >= 0) {
            if (args[inline + 1] !== `${k}=${v}`) { ctx.changes.push(`Changed -e ${args[inline + 1]} → -e ${k}=${v}`); args[inline + 1] = `${k}=${v}`; }
            continue;
          }
          const passed = before.some((a, i) => (a === '-e' || a === '--env') && before[i + 1] === k);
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
        if (isObj(entry.env) && Object.hasOwn(entry.env, k)) { ctx.changes.push(`Removed env ${k}`); const e = { ...entry.env }; delete e[k]; entry.env = e; }
        if (t === 'docker') {
          for (let i = args.length - 2; i >= 0; i--) {
            if ((args[i] === '-e' || args[i] === '--env') && (args[i + 1] === k || String(args[i + 1]).startsWith(k + '='))) { args.splice(i, 2); ctx.changes.push(`Removed -e ${k}`); }
          }
        }
      }
      break;
    }
    case 'set_header': {
      if (t === 'proxy') {
        const i = args.findIndex((a, j) => args[j - 1] === '--header' && HEADER_ARG.exec(a)?.[1].toLowerCase() === action.header.toLowerCase());
        const want = `${action.header}:${action.value}`;
        if (i >= 0 && HEADER_ARG.exec(args[i])[2].trim() === action.value) ctx.already.push(`${action.header} already set`);
        else if (i >= 0) { ctx.changes.push(`Changed --header ${args[i]} → ${want}`); args[i] = want; }
        else { args.push('--header', want); ctx.changes.push(`Added --header ${want} (passed by mcp-remote)`); }
        break;
      }
      entry.headers = { ...(isObj(entry.headers) ? entry.headers : {}) };
      const existing = Object.keys(entry.headers).find(h => h.toLowerCase() === action.header.toLowerCase());
      if (existing && String(entry.headers[existing]).toLowerCase() === String(action.value).toLowerCase()) ctx.already.push(`${action.header} already set`);
      else {
        if (existing && existing !== action.header) delete entry.headers[existing];
        entry.headers[action.header] = action.value;
        ctx.changes.push(existing ? `Changed header ${existing}: ${action.value}` : `Added header ${action.header}: ${action.value}`);
      }
      break;
    }
    case 'toml_config': {
      const has = args.some(a => argMatches(a, action.flag));
      if (has) ctx.warnings.push(`Already uses ${action.flag}. Add these lines to that file:\n${action.snippet}`);
      else { args.push(action.flag, action.path); ctx.changes.push(`Added ${action.flag} ${action.path}`); }
      ctx.files.push({ path: action.path, content: action.snippet, note: has ? 'merge into your existing config file' : 'create next to your mcp.json (or use an absolute path)' });
      break;
    }
    default: throw new Error('Unknown action ' + action.type);
  }
  if (entry.args.length === 0 && !ctx.hadArgs) delete entry.args;
  return true;
}

const LOCKED = new Set(['locked', 'already', 'readonly']);
export const isLocked = status => LOCKED.has(status);

function shapeProblem(entry) {
  if (!isObj(entry)) return 'This entry is not an object, so no client can start it.';
  if (!SERVER_KEYS.some(k => k in entry)) return 'No "command" or "url", so no client can start it.';
  if ('args' in entry && !Array.isArray(entry.args)) return '"args" must be an array of strings. We left this entry unchanged.';
  if (Array.isArray(entry.args) && entry.args.some(a => typeof a !== 'string')) return '"args" has non-string items. Quote every argument. We left this entry unchanged.';
  if ('env' in entry && !isObj(entry.env)) return '"env" must be an object. We left this entry unchanged.';
  if ('headers' in entry && !isObj(entry.headers)) return '"headers" must be an object. We left this entry unchanged.';
  return null;
}

/**
 * Lock down one server entry. Returns {entry, result}.
 * result.status: locked | already | readonly | no-readonly | unknown | deprecated | invalid
 */
export function lockServer(name, original, rules) {
  const problem = shapeProblem(original);
  const ctx = { transport: transportOf(original), changes: [], already: [], warnings: [], files: [], hadArgs: isObj(original) && Array.isArray(original.args) };
  if (problem) {
    ctx.warnings.push(problem);
    return { entry: original, result: { name, transport: ctx.transport, tool: null, status: 'invalid', ctx } };
  }
  const entry = JSON.parse(JSON.stringify(original));
  const transport = ctx.transport;
  const rule = identify(entry, rules);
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
  const actions = rule.actions || [];
  let applied = 0;
  for (const a of actions) if (applyAction(entry, a, ctx)) applied++;
  if (rule.min_version) {
    const m = haystack(entry).match(new RegExp(rule.min_version.package.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '@v?(\\d+\\.\\d+\\.\\d+)'));
    if (m && cmpVersion(m[1], rule.min_version.version) < 0) ctx.warnings.push(`Pinned to ${m[1]}. Upgrade to ${rule.min_version.version} or later — ${rule.min_version.reason}`);
    else if (!m) ctx.warnings.push(`Make sure you run ${rule.min_version.version} or later — ${rule.min_version.reason}`);
  }
  const hasReadMode = actions.length > 0;
  if (hasReadMode && applied === 0) {
    result.status = 'no-readonly';
    const how = transport === 'proxy' ? 'through mcp-remote' : transport === 'http' ? 'as a remote URL' : `the ${transport} way you run it`;
    ctx.warnings.push(`We know a read-only setting for ${rule.name}, but not for running it ${how}. ${rule.readonly_summary || ''}`.trim());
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

// ---------- Codex config.toml ----------
const TOML_BARE = /^[A-Za-z0-9_-]+$/;
const tk = k => TOML_BARE.test(k) ? k : JSON.stringify(k);
const tv = v => Array.isArray(v) ? `[${v.map(x => JSON.stringify(String(x))).join(', ')}]` : JSON.stringify(String(v));
// ${VAR}, ${env:VAR}, ${VAR:-default} as the whole value
const FULL_REF = /^\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}$/;
const ANY_REF = /\$\{[^}]+\}/;

/** Codex config.toml for the given servers (developers.openai.com/codex/mcp).
 *  opts.modes: {name: 'writes'|'prompt'}; opts.disable: Set of names to write enabled = false. */
export function toCodexToml(servers, opts = {}) {
  const modes = opts.modes || {};
  const disable = opts.disable || new Set();
  const out = ['# ~/.codex/config.toml or .codex/config.toml (trusted projects)',
    '# "writes" asks before tools not marked read-only; "prompt" asks before every tool.', ''];
  for (const [name, e] of Object.entries(servers)) {
    if (!isObj(e) || !SERVER_KEYS.some(k => k in e)) { out.push(`# Skipped "${name}": not a valid server entry.`, ''); continue; }
    const base = `mcp_servers.${tk(name)}`;
    const head = [], notes = [];
    const url = e.url || e.serverUrl || e.httpUrl;
    const headers = { ...(isObj(e.headers) ? e.headers : {}) };
    const envHeaders = {};
    if (url) {
      if (ANY_REF.test(url)) notes.push(`# Codex does not expand \${…} in url: replace it with the real address.`);
      if (String(e.type).toLowerCase() === 'sse') notes.push('# Codex connects over streamable HTTP; an SSE-only server may not work.');
      head.push(`url = ${tv(url)}`);
      const auth = Object.keys(headers).find(k => k.toLowerCase() === 'authorization');
      const m = auth && String(headers[auth]).match(/^Bearer\s+\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}$/i);
      if (m) { head.push(`bearer_token_env_var = ${tv(m[1])}`); delete headers[auth]; }
      for (const [k, v] of Object.entries(headers)) {
        const r = String(v).match(FULL_REF);
        if (r) { envHeaders[k] = r[1]; delete headers[k]; }
        else if (ANY_REF.test(String(v))) notes.push(`# Header ${k} mixes text and \${…}; Codex sends it literally. Edit it below.`);
      }
    } else {
      head.push(`command = ${tv(e.command)}`);
      if (Array.isArray(e.args) && e.args.length) head.push(`args = ${tv(e.args)}`);
      if (Array.isArray(e.args) && e.args.some(a => ANY_REF.test(String(a)))) notes.push('# Codex does not expand ${…} inside args: replace those values.');
      if (typeof e.cwd === 'string') head.push(`cwd = ${tv(e.cwd)}`);
    }
    // ${VAR} placeholders are forwarded from Codex's environment via env_vars
    // instead of being written as literal strings.
    const literal = {}, forward = [];
    for (const [k, v] of Object.entries(url || !isObj(e.env) ? {} : e.env)) {
      const m = String(v).match(FULL_REF);
      if (!m) {
        literal[k] = v;
        if (ANY_REF.test(String(v))) notes.push(`# ${k} mixes text and \${…}; Codex sets it literally. Edit it below.`);
        continue;
      }
      forward.push(k);
      if (m[1] !== k) notes.push(`# export ${k} (your mcp.json read it from \${${m[1]}})`);
      if (m[2] !== undefined) notes.push(`# ${k}: the default "${m[2]}" from mcp.json is not applied by Codex`);
    }
    if (forward.length) head.push(`env_vars = ${tv(forward)}`);
    if (e.disabled === true || disable.has(name)) head.push('enabled = false');
    head.push(`default_tools_approval_mode = "${modes[name] || 'writes'}"`);
    out.push(`[${base}]`, ...notes, ...head);
    if (Object.keys(literal).length) {
      out.push('', `[${base}.env]`);
      for (const [k, v] of Object.entries(literal)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    if (url && Object.keys(headers).length) {
      out.push('', `[${base}.http_headers]`);
      for (const [k, v] of Object.entries(headers)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    if (url && Object.keys(envHeaders).length) {
      out.push('', `[${base}.env_http_headers]`);
      for (const [k, v] of Object.entries(envHeaders)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    out.push('');
  }
  return out.join('\n');
}

// ---------- Claude Code permissions ----------
/** The permission-rule prefix for a server (code.claude.com/docs/en/permissions#mcp):
 *  characters other than letters, digits, _ and - become _; names with __ or a trailing _
 *  need the explicit wildcard form. */
export function claudeRule(name) {
  const s = String(name).replace(/[^A-Za-z0-9_-]/g, '_');
  return s.includes('__') || s.endsWith('_') ? `mcp__${s}__*` : `mcp__${s}`;
}

const NEEDS_GUARD = ['no-readonly', 'unknown', 'deprecated', 'invalid'];

/** Claude Code .claude/settings.json deny rules for servers we could not lock. */
export function claudeDeny(results) {
  const deny = [...new Set(results.filter(r => NEEDS_GUARD.includes(r.status)).map(r => claudeRule(r.name)))];
  return { permissions: { deny } };
}

/** Lock down a whole pasted config. */
export function lockdown(text, rules) {
  const { root, key, servers, duplicates } = parseConfig(text);
  const locked = [];
  const results = [];
  for (const [name, entry] of Object.entries(servers)) {
    let out, result;
    if (isObj(entry) && entry.disabled === true) {
      out = entry;
      result = { name, status: 'disabled', transport: transportOf(entry), tool: null, ctx: { changes: [], already: [], warnings: ['Disabled in your config — left as is.'], files: [] } };
    } else {
      ({ entry: out, result } = lockServer(name, entry, rules));
    }
    const w = result.ctx.warnings;
    if (duplicates.includes(name)) w.unshift(`"${name}" appears more than once. JSON keeps only the last copy, so the others are silently ignored. Delete the extras.`);
    if (key === 'mcpServers' && isObj(entry) && result.transport === 'http' && !entry.type && entry.url) {
      w.push('Claude Code needs "type": "http" on URL servers (Cursor does not). Add it if this file is for Claude Code.');
    }
    if (/[^A-Za-z0-9_-]/.test(name)) w.push(`Claude Code server names should use only letters, digits, - and _. Rules for it use ${claudeRule(name)}.`);
    // Object.fromEntries uses define semantics, so a "__proto__" server name stays a plain key.
    locked.push([name, out]);
    results.push(result);
  }
  const lockedServers = Object.fromEntries(locked);
  const output = key ? { ...root, [key]: lockedServers } : lockedServers;
  const counts = results.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
  const modes = Object.fromEntries(results.map(r => [r.name, isLocked(r.status) ? 'writes' : 'prompt']));
  const disable = new Set(results.filter(r => r.status === 'deprecated').map(r => r.name));
  return {
    output, outputText: JSON.stringify(output, null, 2) + '\n', results, counts, duplicates,
    codexToml: toCodexToml(lockedServers, { modes, disable }),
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
